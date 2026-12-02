/**
 * Physics System - Physically Grounded Soft-Body Hydrodynamics
 *
 * Implements realistic low-to-moderate Reynolds number fluid physics:
 * - Hooke's-law spring-damper links with motor oscillation
 * - Anisotropic slender-body fluid drag (Resistive Force Theory: c_normal > c_tangent)
 * - Asymmetric ciliary/flagellar stroke drag (breaks Purcell's Scallop Theorem)
 * - Surface-area + quadratic node fluid drag (NOT mass-proportional!)
 * - Closed-loop Sensor -> Motor kinesis & hydrodynamic chemotactic steering
 * - Zero-allocation scalar inner loops for maximum throughput
 */

import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { SpatialHash } from '../utils/spatial.js';
import { checkBarrierCrossing, getGradient, getSignalGradient, emitSignal } from './environment.js';

// Physics spatial hash for collision detection
let collisionHash = null;

/**
 * Initialize the physics system
 */
export function initPhysics() {
    collisionHash = new SpatialHash(CONFIG.SPATIAL_CELL_SIZE);
}

/**
 * Reset physics module state for deterministic resets
 */
export function resetPhysics() {
    collisionHash = null;
}

/**
 * Main physics update - processes all agents
 */
export function updatePhysics(agents, dt) {
    if (!collisionHash) {
        initPhysics();
    }

    const viscosity = state.environment?.viscosity ?? CONFIG.VISCOSITY_BASE;
    const flowX = state.environment?.current?.x || 0;
    const flowY = state.environment?.current?.y || 0;

    // Phase 1: Reset forces, update motors & sensorimotor actuation
    for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        if (!agent.alive) continue;
        resetForces(agent);
        updateMotors(agent, dt, viscosity);
    }

    // Phase 2: Calculate internal spring-damper forces
    for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        if (!agent.alive) continue;
        calculateSpringForces(agent);
    }

    // Phase 3: Apply anisotropic slender-body hydrodynamics & fluid drag
    for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        if (!agent.alive) continue;
        applyHydrodynamicForces(agent, viscosity, flowX, flowY);
    }

    // Phase 4: Update collision hash and resolve agent-agent collisions
    collisionHash.clear();
    for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        if (!agent.alive) continue;
        collisionHash.insert(agent);
    }
    handleCollisions();

    // Phase 5: Semi-implicit Euler integration & geographic barriers
    for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        if (!agent.alive) continue;
        integrate(agent, dt);
    }

    // Phase 6: Enforce world boundaries
    for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        if (!agent.alive) continue;
        enforceBoundaries(agent);
    }

    // Phase 7: Update agent center of mass & velocity
    for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        if (!agent.alive) continue;
        updateAgentCenter(agent);
    }
}

/**
 * Reset forces on all nodes
 */
function resetForces(agent) {
    const nodes = agent.body.nodes;
    for (let i = 0; i < nodes.length; i++) {
        nodes[i].force.x = 0;
        nodes[i].force.y = 0;
    }
}

/**
 * Update motor phases, apply spring target oscillations, and execute
 * closed-loop sensor-modulated hydrodynamic propulsion/steering.
 */
function updateMotors(agent, dt, viscosity) {
    const motors = agent.body.motors;
    const links = agent.body.links;
    const nodes = agent.body.nodes;
    const sensors = agent.body.sensors;
    const grnSpeedMod = agent.grn_metabolism_modifier || 1.0;

    for (let i = 0; i < motors.length; i++) {
        const motor = motors[i];
        const link = links[motor.attached_to];
        if (!link) continue;

        // Sensorimotor modulation (kinesis + directional taxis)
        let modulation = 1.0;
        let steerDx = 0;
        let steerDy = 0;
        let steerWeight = 0;

        if (motor.sensor_modulation >= 0 && motor.sensor_modulation < sensors.length) {
            const sensor = sensors[motor.sensor_modulation];
            if (sensor) {
                const signal = Number.isFinite(sensor.current_value) ? sensor.current_value : 0;
                // Kinesis: modulate beat amplitude/frequency with sensory input
                modulation = 0.45 + signal * (sensor.output_gain || 1.0);
                if (modulation < 0.25) modulation = 0.25;
                else if (modulation > 2.2) modulation = 2.2;

                if (signal > 0.01 && (sensor.dir_x !== 0 || sensor.dir_y !== 0)) {
                    steerDx = sensor.dir_x;
                    steerDy = sensor.dir_y;
                    steerWeight = Math.min(1.5, signal * (sensor.output_gain || 1.0));
                }
            }
        }

        // Advance oscillator phase (boosted slightly by kinesis & GRN)
        const speedMult = (0.75 + 0.35 * modulation) * (0.8 + 0.2 * grnSpeedMod);
        motor.current_phase += motor.cycle_speed * speedMult * dt * 2.5;
        if (motor.current_phase > Math.PI * 2) {
            motor.current_phase -= Math.PI * 2;
        }

        // Oscillate link rest length
        const oscillation = Math.sin(motor.current_phase) * motor.amplitude * modulation;
        link.target_length = link.rest_length * (1 + oscillation);

        // Realistic ciliary/flagellar hydrodynamic stroke reaction:
        // Active power stroke of a motor-driven asymmetric fin pushes against the
        // viscous fluid, generating thrust proportional to oscillation power,
        // fin area, and viscosity (strictly zero when motor is idle or symmetric!).
        const nodeA = nodes[link.node_a];
        const nodeB = nodes[link.node_b];
        if (nodeA && nodeB) {
            const dx = nodeB.position.x - nodeA.position.x;
            const dy = nodeB.position.y - nodeA.position.y;
            const len = Math.sqrt(dx * dx + dy * dy);
            if (len > 0.001) {
                const tx = dx / len;
                const ty = dy / len;
                const finDrag = link.fin_drag ?? 0.2;
                const asym = link.drag_asymmetry ?? 0;
                const strokeRate = Math.abs(Math.cos(motor.current_phase)) * motor.cycle_speed * motor.amplitude * modulation;
                const fluidCoupling = (0.4 + viscosity * 1.4) * (0.3 + finDrag);

                // Asymmetric ciliary thrust along the link axis (only when |asym| > 0 & motor beats)
                if (Math.abs(asym) > 0.01) {
                    const thrust = strokeRate * asym * fluidCoupling * 125.0;
                    const fx = tx * thrust * 0.5;
                    const fy = ty * thrust * 0.5;
                    nodeA.force.x += fx;
                    nodeA.force.y += fy;
                    nodeB.force.x += fx;
                    nodeB.force.y += fy;
                }

                // Closed-loop chemotactic / prey / viral steering:
                // Motor redirects ciliary power stroke toward sensor target vector
                // (strictly gated by active motor oscillation & paid by motor energy!).
                if (steerWeight > 0) {
                    const steerThrust = strokeRate * fluidCoupling * steerWeight * 80.0;
                    const sfx = steerDx * steerThrust * 0.5;
                    const sfy = steerDy * steerThrust * 0.5;
                    nodeA.force.x += sfx;
                    nodeA.force.y += sfy;
                    nodeB.force.x += sfx;
                    nodeB.force.y += sfy;

                    // Subtle rotational torque aligning body axis with gradient
                    const crossAlign = tx * steerDy - ty * steerDx;
                    const torque = crossAlign * steerThrust * 0.2;
                    const nx = -ty;
                    const ny = tx;
                    nodeB.force.x += nx * torque;
                    nodeB.force.y += ny * torque;
                    nodeA.force.x -= nx * torque;
                    nodeA.force.y -= ny * torque;
                }
            }
        }

        // Honest thermodynamic energy cost proportional to motor effort
        const moveBonus = Number.isFinite(agent.movement_bonus) ? agent.movement_bonus : 1.0;
        const energyCost = motor.energy_cost * (Math.abs(oscillation) + 0.15 * steerWeight) * dt * (1 / Math.max(0.5, moveBonus));
        agent.energy -= energyCost;
    }
}

/**
 * Calculate internal spring-damper forces (Hooke's law + viscous damping)
 */
function calculateSpringForces(agent) {
    const links = agent.body.links;
    const nodes = agent.body.nodes;

    for (let i = 0; i < links.length; i++) {
        const link = links[i];
        const nodeA = nodes[link.node_a];
        const nodeB = nodes[link.node_b];
        if (!nodeA || !nodeB) continue;

        const dx = nodeB.position.x - nodeA.position.x;
        const dy = nodeB.position.y - nodeA.position.y;
        const currentLength = Math.sqrt(dx * dx + dy * dy);
        if (currentLength < 0.0001) continue;

        const invLen = 1 / currentLength;
        const nx = dx * invLen;
        const ny = dy * invLen;

        const targetLength = link.target_length || link.rest_length;
        const displacement = currentLength - targetLength;
        const springForce = link.stiffness * displacement;

        const relVelAlong = (nodeB.velocity.x - nodeA.velocity.x) * nx +
                            (nodeB.velocity.y - nodeA.velocity.y) * ny;
        const totalForce = springForce + link.damping * relVelAlong;

        const fx = totalForce * nx;
        const fy = totalForce * ny;

        nodeA.force.x += fx;
        nodeA.force.y += fy;
        nodeB.force.x -= fx;
        nodeB.force.y -= fy;
    }
}

/**
 * Apply physically realistic anisotropic slender-body fluid drag (Resistive Force Theory)
 * and surface-area + quadratic node drag.
 *
 * Unlike isotropic mass-proportional drag (which cancels all net propulsion),
 * slender-body normal drag > tangential drag plus directional ciliary asymmetry
 * lets oscillating soft-body linkages genuinely paddle and swim through fluid.
 */
function applyHydrodynamicForces(agent, viscosity, flowX, flowY) {
    const baseDrag = CONFIG.BASE_DRAG * (1 + viscosity * 2.0);
    const nodes = agent.body.nodes;
    const links = agent.body.links;

    // 1. Anisotropic slender-body drag per link (c_perp > c_parallel + stroke asymmetry)
    for (let i = 0; i < links.length; i++) {
        const link = links[i];
        const nodeA = nodes[link.node_a];
        const nodeB = nodes[link.node_b];
        if (!nodeA || !nodeB) continue;

        const dx = nodeB.position.x - nodeA.position.x;
        const dy = nodeB.position.y - nodeA.position.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        if (len < 0.001) continue;

        const invLen = 1 / len;
        const tx = dx * invLen;
        const ty = dy * invLen;
        const nx = -ty;
        const ny = tx;

        const finDrag = link.fin_drag ?? 0.2;
        const asym = link.drag_asymmetry ?? 0;
        const lenScale = Math.min(2.5, len * 0.05);

        const cParallelBase = baseDrag * 0.35 * lenScale;
        const cNormal = baseDrag * (1.5 + 2.2 * finDrag) * lenScale;

        // Apply per-end anisotropic fluid reaction (captures flapping/sculling tails!)
        for (let end = 0; end < 2; end++) {
            const node = end === 0 ? nodeA : nodeB;
            const rvx = node.velocity.x - flowX;
            const rvy = node.velocity.y - flowY;

            const vTan = rvx * tx + rvy * ty;
            const vNorm = rvx * nx + rvy * ny;

            // Asymmetric tangential drag (feathered oar / scale / cilia ratchet)
            const asymFactor = vTan < 0 ? (1 + asym) : (1 - asym);
            const cTan = cParallelBase * Math.max(0.15, asymFactor);

            const fTan = -cTan * vTan;
            const fNorm = -cNormal * vNorm;

            node.force.x += (fTan * tx + fNorm * nx) * 0.5;
            node.force.y += (fTan * ty + fNorm * ny) * 0.5;
        }
    }

    // 2. Surface-area + nonlinear quadratic fluid drag on nodes (NOT mass-proportional!)
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const rvx = node.velocity.x - flowX;
        const rvy = node.velocity.y - flowY;
        const speed = Math.sqrt(rvx * rvx + rvy * rvy);

        // Cross-sectional area scales with sqrt(mass), modulated by surface roughness/friction
        const radius = Math.sqrt(Math.max(0.1, node.mass));
        const nodeDrag = baseDrag * radius * (0.45 + 0.55 * (node.friction || 0.3)) * (1 + 0.02 * speed);

        node.force.x -= rvx * nodeDrag;
        node.force.y -= rvy * nodeDrag;

        // Extra wall/substrate friction when touching boundary
        if (node.touching_surface) {
            const friction = (node.friction || 0.3) * CONFIG.SURFACE_FRICTION;
            node.force.x -= node.velocity.x * friction;
            node.force.y -= node.velocity.y * friction;
        }
    }
}

/**
 * Handle collisions between agents
 */
function handleCollisions() {
    const pairs = collisionHash.getPotentialCollisions();

    for (let i = 0; i < pairs.length; i++) {
        const agentA = pairs[i][0];
        const agentB = pairs[i][1];
        if (!agentA.alive || !agentB.alive) continue;

        const dx = agentB.position.x - agentA.position.x;
        const dy = agentB.position.y - agentA.position.y;
        const distSq = dx * dx + dy * dy;

        const radiusA = getAgentCollisionRadius(agentA);
        const radiusB = getAgentCollisionRadius(agentB);
        const minDist = radiusA + radiusB;

        if (distSq < minDist * minDist && distSq > 0.0001) {
            const dist = Math.sqrt(distSq);
            const overlap = minDist - dist;

            const nx = dx / dist;
            const ny = dy / dist;
            const pushForce = overlap * CONFIG.COLLISION_RESPONSE * 10;

            const nodesA = agentA.body.nodes;
            const nodesB = agentB.body.nodes;
            const forcePerNodeA = pushForce / nodesA.length;
            const forcePerNodeB = pushForce / nodesB.length;

            for (let k = 0; k < nodesA.length; k++) {
                nodesA[k].force.x -= nx * forcePerNodeA;
                nodesA[k].force.y -= ny * forcePerNodeA;
            }
            for (let k = 0; k < nodesB.length; k++) {
                nodesB[k].force.x += nx * forcePerNodeB;
                nodesB[k].force.y += ny * forcePerNodeB;
            }
        }
    }
}

/**
 * Get collision radius for an agent
 */
function getAgentCollisionRadius(agent) {
    let maxDistSq = 0;
    const ax = agent.position.x;
    const ay = agent.position.y;
    const nodes = agent.body.nodes;

    for (let i = 0; i < nodes.length; i++) {
        const dx = nodes[i].position.x - ax;
        const dy = nodes[i].position.y - ay;
        const dSq = dx * dx + dy * dy;
        if (dSq > maxDistSq) maxDistSq = dSq;
    }

    return Math.sqrt(maxDistSq) + CONFIG.COLLISION_RADIUS;
}

/**
 * Integrate forces to update velocities and positions
 */
function integrate(agent, dt) {
    const maxSpeed = CONFIG.PHYSICS_MAX_SPEED || 10;
    const maxSpeedSq = maxSpeed * maxSpeed;
    const movementMultiplier = Number.isFinite(agent.movement_bonus) ? agent.movement_bonus : 1;
    const bonusScale = movementMultiplier > 1 ? 1 + (movementMultiplier - 1) * 0.01 : 1;
    const nodes = agent.body.nodes;

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const safeMass = (Number.isFinite(node.mass) && node.mass > 0.05) ? node.mass : 1.0;
        const fx = Number.isFinite(node.force.x) ? node.force.x : 0;
        const fy = Number.isFinite(node.force.y) ? node.force.y : 0;

        const vx0 = Number.isFinite(node.velocity.x) ? node.velocity.x : 0;
        const vy0 = Number.isFinite(node.velocity.y) ? node.velocity.y : 0;
        let vx = (vx0 + (fx / safeMass) * dt) * bonusScale;
        let vy = (vy0 + (fy / safeMass) * dt) * bonusScale;

        const speedSq = vx * vx + vy * vy;
        if (speedSq > maxSpeedSq) {
            const factor = maxSpeed / Math.sqrt(speedSq);
            vx *= factor;
            vy *= factor;
        }

        node.velocity.x = vx;
        node.velocity.y = vy;

        const oldX = node.position.x;
        const oldY = node.position.y;
        const newX = oldX + vx * dt;
        const newY = oldY + vy * dt;

        const barrierCheck = checkBarrierCrossing(oldX, oldY, newX, newY);
        if (barrierCheck.blocked) {
            node.position.x = oldX;
            node.position.y = oldY;
            node.velocity.x = -vx * 0.5;
            node.velocity.y = -vy * 0.5;
        } else {
            node.position.x = newX;
            node.position.y = newY;
        }
    }
}

/**
 * Enforce world boundaries
 */
function enforceBoundaries(agent) {
    const margin = 2;
    const bounce = 0.3;
    const maxX = CONFIG.WORLD_WIDTH - margin;
    const maxY = CONFIG.WORLD_HEIGHT - margin;
    const nodes = agent.body.nodes;

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        node.touching_surface = false;

        if (node.position.x < margin) {
            node.position.x = margin;
            node.velocity.x *= -bounce;
            node.touching_surface = true;
        } else if (node.position.x > maxX) {
            node.position.x = maxX;
            node.velocity.x *= -bounce;
            node.touching_surface = true;
        }

        if (node.position.y < margin) {
            node.position.y = margin;
            node.velocity.y *= -bounce;
            node.touching_surface = true;
        } else if (node.position.y > maxY) {
            node.position.y = maxY;
            node.velocity.y *= -bounce;
            node.touching_surface = true;
        }
    }
}

/**
 * Update agent center of mass position and velocity
 */
function updateAgentCenter(agent) {
    const nodes = agent.body.nodes;
    if (nodes.length === 0) return;

    let cx = 0, cy = 0;
    let vx = 0, vy = 0;
    let totalMass = 0;

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const mass = node.mass;
        cx += node.position.x * mass;
        cy += node.position.y * mass;
        vx += node.velocity.x * mass;
        vy += node.velocity.y * mass;
        totalMass += mass;
    }

    if (totalMass > 0) {
        const invMass = 1 / totalMass;
        agent.position.x = cx * invMass;
        agent.position.y = cy * invMass;
        agent.velocity.x = vx * invMass;
        agent.velocity.y = vy * invMass;
    }
}

/**
 * Apply external force to an agent (used by other systems)
 */
export function applyForceToAgent(agent, fx, fy) {
    if (!agent.alive || agent.body.nodes.length === 0) return;
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) return;

    const nodes = agent.body.nodes;
    const perNodeX = fx / nodes.length;
    const perNodeY = fy / nodes.length;

    for (let i = 0; i < nodes.length; i++) {
        nodes[i].force.x += perNodeX;
        nodes[i].force.y += perNodeY;
    }
}

/**
 * Apply impulse to agent (instant velocity change across soft-body nodes)
 */
export function applyImpulseToAgent(agent, ix, iy) {
    if (!agent.alive || agent.body.nodes.length === 0) return;
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return;

    const nodes = agent.body.nodes;
    const perNodeX = ix / nodes.length;
    const perNodeY = iy / nodes.length;

    for (let i = 0; i < nodes.length; i++) {
        nodes[i].velocity.x += perNodeX;
        nodes[i].velocity.y += perNodeY;
    }
}

/**
 * Get the physics spatial hash (for external queries)
 */
export function getCollisionHash() {
    return collisionHash;
}

/**
 * Update all sensors on an agent with both scalar intensity AND directional vector
 * for closed-loop chemotaxis, quorum sensing, prey pursuit, and threat avoidance.
 */
export function updateSensors(agent, environment, nearbyAgents) {
    const ax = agent.position.x;
    const ay = agent.position.y;
    const sensors = agent.body.sensors;

    // Cooperating / communicating agents emit quorum-sensing pheromones
    const comm = agent.genome.social?.communication;
    if (comm && comm.signal_emission > 0.2 && state.tick % 4 === 0) {
        emitSignal(ax, ay, comm.signal_emission * 0.08);
    }

    for (let i = 0; i < sensors.length; i++) {
        const sensor = sensors[i];
        sensor.current_value = 0;
        sensor.dir_x = 0;
        sensor.dir_y = 0;
        const range = sensor.range || 60;
        const rangeSq = range * range;

        switch (sensor.type) {
            case 'chemical': {
                // Sample real chemical gradient from environment.js
                const resourceTarget = (sensor.target === 'living_agent' || sensor.target === 'dead_agent')
                    ? (agent.genome.metabolism?.primary_food || 'chemical_A')
                    : (sensor.target || 'chemical_A');
                const grad = getGradient(agent.position, resourceTarget);
                let val = grad.strength || 0;
                let gx = grad.x || 0;
                let gy = grad.y || 0;

                // Also sense nearest high-value food particle within range (chemotaxis toward food!)
                let bestFoodDistSq = rangeSq;
                let bestFood = null;
                const foods = state.foodParticles;
                for (let f = 0; f < foods.length; f++) {
                    const food = foods[f];
                    const dx = food.position.x - ax;
                    const dy = food.position.y - ay;
                    const dSq = dx * dx + dy * dy;
                    if (dSq < bestFoodDistSq && dSq > 0.01) {
                        bestFoodDistSq = dSq;
                        bestFood = food;
                    }
                }
                if (bestFood) {
                    const d = Math.sqrt(bestFoodDistSq);
                    const foodPull = 1 - d / range;
                    gx = gx * 0.35 + ((bestFood.position.x - ax) / d) * 0.65;
                    gy = gy * 0.35 + ((bestFood.position.y - ay) / d) * 0.65;
                    const gLen = Math.sqrt(gx * gx + gy * gy) || 1;
                    gx /= gLen;
                    gy /= gLen;
                    val = Math.max(val, foodPull);
                }

                sensor.current_value = val;
                sensor.dir_x = gx;
                sensor.dir_y = gy;
                break;
            }

            case 'thermal': {
                const temp = environment?.temperature ?? 0.5;
                const optimal = agent.genome.metabolism?.efficiency ?? 0.5;
                sensor.current_value = Math.min(1, Math.abs(temp - optimal) * 2);
                break;
            }

            case 'proximity': {
                let nearestDistSq = rangeSq;
                let ndx = 0, ndy = 0;
                for (let j = 0; j < nearbyAgents.length; j++) {
                    const other = nearbyAgents[j];
                    if (other === agent || !other.alive) continue;
                    const dx = other.position.x - ax;
                    const dy = other.position.y - ay;
                    const dSq = dx * dx + dy * dy;
                    if (dSq < nearestDistSq && dSq > 0.01) {
                        nearestDistSq = dSq;
                        ndx = dx;
                        ndy = dy;
                    }
                }
                if (nearestDistSq < rangeSq) {
                    const d = Math.sqrt(nearestDistSq);
                    sensor.current_value = 1 - d / range;
                    sensor.dir_x = ndx / d;
                    sensor.dir_y = ndy / d;
                }
                break;
            }

            case 'kin': {
                let kinCount = 0;
                let sumX = 0, sumY = 0;
                const myMarker = agent.genome.species_marker;
                for (let j = 0; j < nearbyAgents.length; j++) {
                    const other = nearbyAgents[j];
                    if (other === agent || !other.alive) continue;
                    const dx = other.position.x - ax;
                    const dy = other.position.y - ay;
                    const dSq = dx * dx + dy * dy;
                    if (dSq <= rangeSq && dSq > 0.01) {
                        if (Math.abs(myMarker - other.genome.species_marker) < CONFIG.KIN_RECOGNITION_THRESHOLD) {
                            kinCount++;
                            sumX += dx;
                            sumY += dy;
                        }
                    }
                }
                if (kinCount > 0) {
                    const d = Math.sqrt(sumX * sumX + sumY * sumY) || 1;
                    sensor.current_value = Math.min(1, kinCount / 5);
                    sensor.dir_x = sumX / d;
                    sensor.dir_y = sumY / d;
                }
                break;
            }

            case 'viral': {
                // Threat avoidance: steer AWAY from nearest virus!
                let virusCount = 0;
                let repX = 0, repY = 0;
                const viruses = state.viruses;
                for (let v = 0; v < viruses.length; v++) {
                    const virus = viruses[v];
                    const dx = ax - virus.position.x;
                    const dy = ay - virus.position.y;
                    const dSq = dx * dx + dy * dy;
                    if (dSq <= rangeSq && dSq > 0.01) {
                        const invD = 1 / Math.sqrt(dSq);
                        virusCount++;
                        repX += dx * invD;
                        repY += dy * invD;
                    }
                }
                if (virusCount > 0) {
                    const d = Math.sqrt(repX * repX + repY * repY) || 1;
                    sensor.current_value = Math.min(1, virusCount / 3);
                    sensor.dir_x = repX / d;
                    sensor.dir_y = repY / d;
                }
                break;
            }

            case 'signal': {
                // Real quorum-sensing pheromone field gradient!
                const sig = getSignalGradient(agent.position);
                sensor.current_value = sig.strength;
                sensor.dir_x = sig.x;
                sensor.dir_y = sig.y;
                break;
            }

            case 'prey': {
                let preySignal = 0;
                let bestDx = 0, bestDy = 0;
                const target = sensor.target || 'both';
                const myNodes = agent.genome.nodes.length;

                if (target === 'living' || target === 'both') {
                    for (let j = 0; j < nearbyAgents.length; j++) {
                        const other = nearbyAgents[j];
                        if (other === agent || !other.alive) continue;
                        const dx = other.position.x - ax;
                        const dy = other.position.y - ay;
                        const dSq = dx * dx + dy * dy;
                        if (dSq <= rangeSq && dSq > 0.01) {
                            const d = Math.sqrt(dSq);
                            const sizeRatio = myNodes / other.genome.nodes.length;
                            const energyRatio = agent.energy / (other.energy + 1);
                            const preyValue = Math.min(1, (sizeRatio + energyRatio) * 0.5) * (1 - d / range);
                            if (preyValue > preySignal) {
                                preySignal = preyValue;
                                bestDx = dx / d;
                                bestDy = dy / d;
                            }
                        }
                    }
                }

                if (target === 'dead' || target === 'both') {
                    const corpses = state.corpses;
                    for (let c = 0; c < corpses.length; c++) {
                        const corpse = corpses[c];
                        if (corpse.energy <= 0) continue;
                        const dx = corpse.position.x - ax;
                        const dy = corpse.position.y - ay;
                        const dSq = dx * dx + dy * dy;
                        if (dSq <= rangeSq && dSq > 0.01) {
                            const d = Math.sqrt(dSq);
                            const corpseValue = Math.min(1, corpse.energy / 50) * (1 - d / range);
                            if (corpseValue > preySignal) {
                                preySignal = corpseValue;
                                bestDx = dx / d;
                                bestDy = dy / d;
                            }
                        }
                    }
                }

                sensor.current_value = preySignal;
                sensor.dir_x = bestDx;
                sensor.dir_y = bestDy;
                break;
            }
        }

        sensor.current_value = Math.min(2, sensor.current_value * (sensor.sensitivity || 1));
    }
}

/**
 * Calculate kinetic energy of an agent
 */
export function getKineticEnergy(agent) {
    let ke = 0;
    const nodes = agent.body.nodes;
    for (let i = 0; i < nodes.length; i++) {
        const vx = nodes[i].velocity.x;
        const vy = nodes[i].velocity.y;
        ke += 0.5 * nodes[i].mass * (vx * vx + vy * vy);
    }
    return ke;
}

/**
 * Calculate potential energy stored in springs
 */
export function getPotentialEnergy(agent) {
    let pe = 0;
    const links = agent.body.links;
    const nodes = agent.body.nodes;
    for (let i = 0; i < links.length; i++) {
        const link = links[i];
        const nodeA = nodes[link.node_a];
        const nodeB = nodes[link.node_b];
        if (!nodeA || !nodeB) continue;

        const dx = nodeB.position.x - nodeA.position.x;
        const dy = nodeB.position.y - nodeA.position.y;
        const displacement = Math.sqrt(dx * dx + dy * dy) - link.rest_length;
        pe += 0.5 * link.stiffness * displacement * displacement;
    }
    return pe;
}

/**
 * Check if physics is stable (no NaN values)
 */
export function isPhysicsStable(agent) {
    const nodes = agent.body.nodes;
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!Number.isFinite(n.position.x) || !Number.isFinite(n.position.y) ||
            !Number.isFinite(n.velocity.x) || !Number.isFinite(n.velocity.y)) {
            return false;
        }
    }
    return true;
}

/**
 * Reset physics state for an agent (emergency recovery)
 */
export function resetPhysicsState(agent) {
    const centerX = Number.isFinite(agent.position.x) ? agent.position.x : CONFIG.WORLD_WIDTH / 2;
    const centerY = Number.isFinite(agent.position.y) ? agent.position.y : CONFIG.WORLD_HEIGHT / 2;

    for (let i = 0; i < agent.body.nodes.length; i++) {
        const genomeNode = agent.genome.nodes[i];
        if (genomeNode) {
            agent.body.nodes[i].position.x = centerX + genomeNode.position.x;
            agent.body.nodes[i].position.y = centerY + genomeNode.position.y;
        }
        agent.body.nodes[i].velocity.x = 0;
        agent.body.nodes[i].velocity.y = 0;
        agent.body.nodes[i].force.x = 0;
        agent.body.nodes[i].force.y = 0;
    }

    for (const link of agent.body.links) {
        link.target_length = link.rest_length;
    }
    for (const motor of agent.body.motors) {
        motor.current_phase = motor.phase_offset;
    }
}
