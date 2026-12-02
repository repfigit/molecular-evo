/**
 * Headless Deterministic Simulation Engine
 *
 * DOM-free simulation kernel shared identically by the browser UI (main.js),
 * automated tests (node --test), and headless CLI experiment runners.
 */

import { CONFIG } from '../config.js';
import {
    state,
    resetState,
    updateStats,
    recordHistory,
    ageVisualEvents,
    addAgents,
    entityIndex,
    updateFrameCache,
    getAliveAgents,
    getPopDensity,
    removeDeadAgents
} from '../state.js';
import { setSeed, getSeed, getRNGState } from '../utils/rng.js';
import { SpatialHash } from '../utils/spatial.js';
import { calculateDisplayCost, calculateGRNExpression, applyGRNModulation } from '../core/genome.js';
import { updatePlasticity, resetBonuses, updateLearning } from '../core/agent.js';
import { initializePopulation } from '../core/population.js';
import { updateSpeciesTracking } from '../core/species.js';
import { resetPhysics, updatePhysics, updateSensors } from '../systems/physics.js';
import { initEnvironment, updateEnvironment, processFeeding } from '../systems/environment.js';
import { processEvolution, calculateFitness, getDensityEffects } from '../systems/evolution.js';
import { processCompetition, resetCompetition } from '../systems/competition.js';
import { processCooperation, resetCooperation } from '../systems/cooperation.js';
import { processSymbiosis } from '../systems/symbiosis.js';
import { processHGT } from '../systems/hgt.js';
import { processViral, initViruses } from '../systems/viral.js';
import { processImmunity } from '../systems/immunity.js';
import { processEvents, resetEvents } from '../systems/events.js';
import { initFood, updateFood, resetFood } from '../systems/food.js';
import { processPredation, resetPredation } from '../systems/predation.js';
import { processCorpses } from '../systems/corpse.js';

export class SimulationEngine {
    constructor(options = {}) {
        this.spatialHash = new SpatialHash(CONFIG.SPATIAL_CELL_SIZE);
        this.seed = options.seed ?? CONFIG.DEFAULT_SEED;
        this.onHistoryTick = options.onHistoryTick || null;
        this.onTickComplete = options.onTickComplete || null;
    }

    /**
     * Initialize or re-initialize a fresh deterministic simulation world.
     */
    init(options = {}) {
        const seed = options.seed ?? this.seed ?? CONFIG.DEFAULT_SEED;
        const agentCount = options.agentCount ?? CONFIG.INITIAL_AGENT_COUNT;
        const virusCount = options.virusCount ?? CONFIG.INITIAL_VIRUS_COUNT;
        const foodCount = options.foodCount ?? Math.floor(CONFIG.FOOD_MAX_COUNT / 2);

        this.seed = setSeed(seed);

        // Reset global & module-level state cleanly for bit-exact determinism
        this.spatialHash = new SpatialHash(CONFIG.SPATIAL_CELL_SIZE);
        resetPhysics();
        resetCompetition();
        resetCooperation();
        resetPredation();
        resetFood();
        resetEvents();
        resetState();

        state.seed = this.seed;

        // Initialize environment and food
        initEnvironment();
        initFood(foodCount);

        // Initialize population
        const initialAgents = initializePopulation(agentCount);
        state.agents = [];
        entityIndex.agents.clear();
        addAgents(initialAgents);

        for (const agent of state.agents) {
            this.spatialHash.insert(agent);
        }

        // Species tracking & viruses
        updateSpeciesTracking(state.agents);
        initViruses(virusCount);

        // Prime cache and stats
        updateFrameCache(true);
        updateStats();

        return this;
    }

    /**
     * Reset the simulation (alias for init with preserved/new seed).
     */
    reset(options = {}) {
        return this.init(options);
    }

    /**
     * Advance the simulation by one fixed timestep dt.
     */
    step(dt = CONFIG.DT) {
        const startTime = typeof performance !== 'undefined' ? performance.now() : 0;

        state.tick++;
        state.deltaTime = dt;

        // Cache alive agents once at start of tick
        updateFrameCache(true);
        let aliveAgents = getAliveAgents();
        const popDensity = getPopDensity();
        const densityEffects = getDensityEffects();

        const envTemp = state.environment ? state.environment.temperature : 0.5;
        let tempStressFactor = 1.0;
        if (state.environment) {
            const tempDiff = Math.abs(envTemp - 0.5);
            tempStressFactor = 1 + tempDiff * 2;
        }

        // Environment & food
        updateEnvironment(dt);
        updateFood(dt);

        // Soft-body physics
        updatePhysics(aliveAgents, dt);

        // Per-agent physiology, plasticity, learning, GRN, feeding, metabolism
        const updateGRN = (state.tick % 5 === 0);
        for (const agent of aliveAgents) {
            resetBonuses(agent);
            updatePlasticity(agent, envTemp, dt);
            updateLearning(agent, dt, state.tick);

            if (updateGRN) {
                const grnExpression = calculateGRNExpression(agent, state.environment, popDensity);
                applyGRNModulation(agent, grnExpression);
            }

            processFeeding(agent, dt);
            agent.age++;

            const plasticityMod = agent.plasticity ? agent.plasticity.metabolic_upregulation : 1.0;
            const grnMetaMod = agent.grn_metabolism_modifier || 1.0;
            let metabolismCost = CONFIG.BASE_METABOLISM_COST * plasticityMod * grnMetaMod * dt;
            metabolismCost *= tempStressFactor;
            metabolismCost *= densityEffects.metabolismMultiplier;

            agent.energy -= metabolismCost;

            const displayCost = calculateDisplayCost(agent, dt);
            agent.energy -= displayCost;

            if (state.tick % 100 === 0) {
                calculateFitness(agent);
            }
        }

        // Evolution (deaths, births, population control, single generation counter)
        const didEvolutionStep = (state.tick % CONFIG.REPRODUCTION_INTERVAL === 0);
        processEvolution(dt);

        // Refresh alive cache immediately after births/deaths so downstream
        // systems never process stale dead agents or skip newborns
        if (didEvolutionStep) {
            updateFrameCache(true);
            aliveAgents = getAliveAgents();
        }

        // Update spatial hash with current alive agents
        this.spatialHash.updateAll(aliveAgents);

        // Social systems
        if (CONFIG.ENABLE_COMPETITION) {
            processCompetition(aliveAgents, this.spatialHash, dt);
        }
        if (CONFIG.ENABLE_COOPERATION) {
            processCooperation(aliveAgents, this.spatialHash, dt);
        }
        if (CONFIG.ENABLE_SYMBIOSIS) {
            processSymbiosis(aliveAgents, this.spatialHash, dt);
        }

        // Predation & scavenging
        if (CONFIG.ENABLE_PREDATION) {
            processPredation(aliveAgents, this.spatialHash, dt);
            processCorpses(aliveAgents, this.spatialHash, dt);
        }

        // HGT, Viruses, Immunity, Events
        if (CONFIG.ENABLE_HGT) {
            processHGT(aliveAgents, this.spatialHash, dt);
        }
        if (CONFIG.ENABLE_VIRUSES) {
            processViral(aliveAgents, this.spatialHash, dt);
        }
        if (CONFIG.ENABLE_IMMUNITY) {
            processImmunity(aliveAgents, dt);
        }
        if (CONFIG.ENABLE_CATASTROPHES) {
            processEvents(dt);
        }

        // Periodic dead agent array compaction
        if (state.tick % 50 === 0) {
            removeDeadAgents();
            updateFrameCache(true);
            aliveAgents = getAliveAgents();
        }

        // Update sensors for alive agents
        for (const agent of aliveAgents) {
            if (!agent.alive) continue;
            if (agent.body.sensors.length > 0) {
                const nearbyAgents = this.spatialHash.query(
                    agent.position.x,
                    agent.position.y,
                    100
                );
                updateSensors(agent, state.environment, nearbyAgents);
            }
        }

        // Age visual events
        ageVisualEvents();

        // Periodic stats & history recording
        if (state.tick % 100 === 0) {
            updateStats();
            recordHistory();
            if (this.onHistoryTick) {
                this.onHistoryTick(state.tick);
            }
        }

        if (this.onTickComplete) {
            this.onTickComplete(state.tick);
        }

        state.systemsTime = (typeof performance !== 'undefined' ? performance.now() : 0) - startTime;
    }

    /**
     * Run N fixed timesteps synchronously (headless batch execution).
     */
    runTicks(count, dt = CONFIG.DT) {
        for (let i = 0; i < count; i++) {
            this.step(dt);
        }
        updateStats();
        return this.getSummary();
    }

    /**
     * Return a compact quantitative summary of the current simulation state.
     */
    getSummary() {
        const alive = state.agents.filter(a => a.alive);
        let sumNodes = 0;
        let sumMotors = 0;
        let sumSensors = 0;
        let sumSpeed = 0;
        let maxGenomeGen = 0;
        let nanAgents = 0;

        for (const a of alive) {
            sumNodes += a.body.nodes.length;
            sumMotors += a.body.motors.length;
            sumSensors += a.body.sensors.length;
            const spd = Math.hypot(a.velocity.x, a.velocity.y);
            if (!Number.isFinite(spd) || !Number.isFinite(a.position.x) || !Number.isFinite(a.position.y) || !Number.isFinite(a.energy)) {
                nanAgents++;
            } else {
                sumSpeed += spd;
            }
            if ((a.genome.generation || 0) > maxGenomeGen) {
                maxGenomeGen = a.genome.generation || 0;
            }
        }

        const n = alive.length || 1;
        return {
            seed: getSeed(),
            tick: state.tick,
            generation: state.generation,
            aliveCount: alive.length,
            speciesCount: state.stats.speciesCount,
            avgEnergy: state.stats.avgEnergy,
            avgFitness: state.stats.avgFitness,
            avgNodes: alive.length ? sumNodes / n : 0,
            avgMotors: alive.length ? sumMotors / n : 0,
            avgSensors: alive.length ? sumSensors / n : 0,
            avgSpeed: alive.length ? sumSpeed / n : 0,
            maxGenomeGen,
            foodCount: state.foodParticles.length,
            corpseCount: state.corpses.length,
            virusCount: state.viruses.length,
            dnaCount: state.dnaFragments.length,
            cooperatingCount: state.cooperativeLinks.length,
            symbioticCount: state.symbioticPairs.length,
            season: state.currentSeason,
            weather: state.currentWeather,
            nanAgents
        };
    }

    /**
     * Compute a fast deterministic FNV-1a state fingerprint for reproducibility tests.
     */
    getStateHash() {
        let h = 2166136261 >>> 0;
        const mix = (val) => {
            const n = Math.round((Number.isFinite(val) ? val : 0) * 1000) | 0;
            h ^= n & 0xff; h = Math.imul(h, 16777619) >>> 0;
            h ^= (n >>> 8) & 0xff; h = Math.imul(h, 16777619) >>> 0;
            h ^= (n >>> 16) & 0xff; h = Math.imul(h, 16777619) >>> 0;
            h ^= (n >>> 24) & 0xff; h = Math.imul(h, 16777619) >>> 0;
        };

        mix(state.tick);
        mix(state.generation);
        mix(state.agents.length);
        mix(state.viruses.length);
        mix(state.foodParticles.length);
        mix(state.corpses.length);
        mix(state.dnaFragments.length);
        mix(getRNGState().state);

        for (const a of state.agents) {
            mix(a.alive ? 1 : 0);
            mix(a.age);
            mix(a.energy);
            mix(a.position.x);
            mix(a.position.y);
            mix(a.velocity.x);
            mix(a.velocity.y);
            mix(a.genome.species_marker);
        }

        return h.toString(16).padStart(8, '0');
    }
}
