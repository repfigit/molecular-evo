import test from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { state, resetState } from '../js/state.js';
import { setSeed } from '../js/utils/rng.js';
import { initEnvironment, emitSignal, getSignalGradient, setGeographicBarriers } from '../js/systems/environment.js';
import { generatePrimordialGenome } from '../js/core/genome.js';
import { createAgent } from '../js/core/agent.js';
import { updatePhysics, updateSensors, resetPhysics } from '../js/systems/physics.js';

function setupOpenTank(seed = 42) {
    setSeed(seed);
    resetPhysics();
    resetState();
    initEnvironment();
    setGeographicBarriers([]);
    state.environment.current = { x: 0, y: 0 };
}

test('Passive 0-motor proto-cell stays stationary in open water (zero free energy)', () => {
    setupOpenTank(101);
    const g = generatePrimordialGenome();
    g.motors = [];
    const agent = createAgent(g, { position: { x: 400, y: 300 } });
    for (const n of agent.body.nodes) { n.velocity.x = 0; n.velocity.y = 0; }
    const x0 = agent.position.x;
    const y0 = agent.position.y;

    for (let t = 0; t < 500; t++) {
        updatePhysics([agent], CONFIG.DT);
    }

    const disp = Math.hypot(agent.position.x - x0, agent.position.y - y0);
    assert.ok(disp < 3.0, `Passive 0-motor blob should not drift in open water (moved ${disp.toFixed(2)} px)`);
});

test('Anisotropic fluid hydrodynamics lets motile soft-body organism swim > 60px from rest', () => {
    setupOpenTank(102);
    const g = generatePrimordialGenome();
    // Bilateral symmetric 3-node swimmer (balanced head/tail mass + flanking cilia/fin links)
    g.nodes = [
        { id: 0, position: { x: 18, y: 0 }, mass: 1.5, friction: 0.2 },
        { id: 1, position: { x: -10, y: 12 }, mass: 1.0, friction: 0.2 },
        { id: 2, position: { x: -10, y: -12 }, mass: 1.0, friction: 0.2 }
    ];
    g.links = [
        { id: 0, node_a: 1, node_b: 0, rest_length: Math.hypot(28, -12), stiffness: 40, damping: 0.8, fin_drag: 0.65, drag_asymmetry: 0.6 },
        { id: 1, node_a: 2, node_b: 0, rest_length: Math.hypot(28, 12), stiffness: 40, damping: 0.8, fin_drag: 0.65, drag_asymmetry: 0.6 },
        { id: 2, node_a: 1, node_b: 2, rest_length: 24, stiffness: 50, damping: 0.8, fin_drag: 0.2, drag_asymmetry: 0.0 }
    ];
    g.motors = [
        { id: 0, attached_to: 0, cycle_speed: 5.0, amplitude: 0.2, phase_offset: 0, energy_cost: 0.08, sensor_modulation: -1 },
        { id: 1, attached_to: 1, cycle_speed: 5.0, amplitude: 0.2, phase_offset: 0, energy_cost: 0.08, sensor_modulation: -1 }
    ];

    const swimmer = createAgent(g, { position: { x: 400, y: 300 } });
    for (const n of swimmer.body.nodes) { n.velocity.x = 0; n.velocity.y = 0; }
    const x0 = swimmer.position.x;
    const y0 = swimmer.position.y;
    const e0 = swimmer.energy;

    for (let t = 0; t < 500; t++) {
        updatePhysics([swimmer], CONFIG.DT);
    }

    const disp = Math.hypot(swimmer.position.x - x0, swimmer.position.y - y0);
    assert.ok(disp > 60, `Motile swimmer should displace > 60 px in 500 ticks (moved ${disp.toFixed(2)} px)`);
    assert.ok(swimmer.energy < e0, 'Swimming must consume real metabolic motor energy');
});

test('Closed-loop chemical sensor steers motile swimmer toward food target', () => {
    setupOpenTank(103);
    const g = generatePrimordialGenome();
    g.links[0].fin_drag = 0.5;
    g.links[0].drag_asymmetry = 0.1;
    g.sensors = [{ id: 0, type: 'chemical', sensitivity: 1.0, range: 85, target: 'chemical_A', output_gain: 1.5 }];
    g.motors = [{
        id: 0,
        attached_to: 0,
        cycle_speed: 4.5,
        amplitude: 0.35,
        phase_offset: 0,
        energy_cost: 0.08,
        sensor_modulation: 0
    }];

    const agent = createAgent(g, { position: { x: 400, y: 300 } });
    for (const n of agent.body.nodes) { n.velocity.x = 0; n.velocity.y = 0; }
    const target = { x: 455, y: 300 };
    state.foodParticles = [{ id: 'food-1', position: { ...target }, energy: 30 }];

    const dStart = Math.hypot(agent.position.x - target.x, agent.position.y - target.y);
    for (let t = 0; t < 250; t++) {
        updateSensors(agent, state.environment, []);
        updatePhysics([agent], CONFIG.DT);
    }
    const dEnd = Math.hypot(agent.position.x - target.x, agent.position.y - target.y);

    assert.ok(agent.body.sensors[0].current_value > 0, 'Chemical sensor must read non-zero signal');
    assert.ok(dEnd < dStart - 15, `Chemotactic swimmer should approach food (${dStart.toFixed(1)} -> ${dEnd.toFixed(1)})`);
});

test('Quorum-sensing signal field emits, diffuses, and guides signal sensors', () => {
    setupOpenTank(104);
    emitSignal(420, 300, 0.9);
    const grad = getSignalGradient({ x: 400, y: 300 });
    assert.ok(grad.strength > 0, 'Signal gradient strength should be > 0 near emitter');
    assert.ok(grad.x > 0.5, `Signal gradient should point toward +x emitter (got gx=${grad.x})`);
});
