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
import { resetPhylogeny, samplePhylogeny, getPhylogenyData } from '../core/phylogeny.js';
import { applyScenarioConfig } from '../scenarios/presets.js';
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
import { updateCoevolution, resetCoevolution, getCoevolutionStats } from '../systems/coevolution.js';
import {
    initializeHabitatPatches,
    processMigration,
    updatePatchStatistics,
    resetMetapopulation,
    getMetapopulationStats
} from '../systems/metapopulation.js';
import {
    updatePopulationGenetics,
    resetPopulationGenetics,
    getPopulationGeneticsStats
} from '../systems/population-genetics.js';

export class SimulationEngine {
    constructor(options = {}) {
        this.spatialHash = new SpatialHash(CONFIG.SPATIAL_CELL_SIZE);
        this.seed = options.seed ?? CONFIG.DEFAULT_SEED;
        this.scenarioId = options.scenario || 'primordial-soup';
        this.onHistoryTick = options.onHistoryTick || null;
        this.onTickComplete = options.onTickComplete || null;
        this.emergenceHistory = [];
    }

    /**
     * Initialize or re-initialize a fresh deterministic simulation world.
     */
    init(options = {}) {
        let scenarioInit = {};
        if (options.scenario) {
            const preset = applyScenarioConfig(options.scenario);
            this.scenarioId = preset.id;
            scenarioInit = preset.initOptions || {};
        } else if (!options.preserveConfig) {
            // Keep current scenario ID unless explicitly reset
            this.scenarioId = this.scenarioId || 'primordial-soup';
        }

        const merged = { ...scenarioInit, ...options };
        const seed = merged.seed ?? this.seed ?? CONFIG.DEFAULT_SEED;
        const agentCount = merged.agentCount ?? CONFIG.INITIAL_AGENT_COUNT;
        const virusCount = merged.virusCount ?? CONFIG.INITIAL_VIRUS_COUNT;
        const foodCount = merged.foodCount ?? Math.floor(CONFIG.FOOD_MAX_COUNT / 2);
        const primordial = merged.primordial !== false;

        this.seed = setSeed(seed);
        this.emergenceHistory = [];

        // Reset global & module-level state cleanly for bit-exact determinism
        this.spatialHash = new SpatialHash(CONFIG.SPATIAL_CELL_SIZE);
        resetPhysics();
        resetCompetition();
        resetCooperation();
        resetPredation();
        resetFood();
        resetEvents();
        resetCoevolution();
        resetMetapopulation();
        resetPopulationGenetics();
        resetPhylogeny();
        resetState();

        state.seed = this.seed;
        state.scenarioId = this.scenarioId;

        // Initialize environment, metapopulation patches, and food
        initEnvironment();
        initializeHabitatPatches({ patchCount: merged.patchCount || 4 });
        initFood(foodCount);

        // Initialize population (primordial lower-order proto-cells by default)
        const initialAgents = initializePopulation(agentCount, {
            primordial,
            plasmidSeedRate: merged.plasmidSeedRate ?? 0.18,
            founderClades: merged.founderClades
        });
        state.agents = [];
        entityIndex.agents.clear();
        addAgents(initialAgents);

        for (const agent of state.agents) {
            this.spatialHash.insert(agent);
        }

        // Species tracking, phylogeny baseline & viruses
        updateSpeciesTracking(state.agents);
        samplePhylogeny(state.agents, 0);
        initViruses(virusCount);

        // Prime cache, stats, and baseline tick-0 emergence metrics
        updateFrameCache(true);
        updatePatchStatistics(state.agents);
        updateStats();
        this.emergenceHistory.push(this.computeOrderMetrics());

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

        // Anisotropic hydrodynamic soft-body physics
        updatePhysics(aliveAgents, dt);

        // Per-agent physiology, plasticity, learning, GRN, feeding, metabolism
        const updateGRN = (state.tick % 5 === 0);
        const updateFit = (state.tick % 100 === 0);
        for (let i = 0; i < aliveAgents.length; i++) {
            const agent = aliveAgents[i];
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
            // Realistic thermodynamic maintenance cost scales mildly with complexity
            const sensorCost = agent.body.sensors.length * 0.008;
            let metabolismCost = (CONFIG.BASE_METABOLISM_COST + sensorCost) * plasticityMod * grnMetaMod * dt;
            metabolismCost *= tempStressFactor;
            metabolismCost *= densityEffects.metabolismMultiplier;

            agent.energy -= metabolismCost;

            const displayCost = calculateDisplayCost(agent, dt);
            agent.energy -= displayCost;

            if (updateFit) {
                calculateFitness(agent);
            }
        }

        // Evolution (deaths, births, population control, single generation counter)
        const didEvolutionStep = (state.tick % CONFIG.REPRODUCTION_INTERVAL === 0);
        processEvolution(dt);

        // Refresh alive cache immediately after births/deaths
        if (didEvolutionStep) {
            updateFrameCache(true);
            aliveAgents = getAliveAgents();
        }

        // Update spatial hash with current alive agents
        this.spatialHash.updateAll(aliveAgents);

        // Social & ecological systems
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

        // Molecular genetics: HGT, Viruses, Immunity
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

        // Metapopulation migration, Red Queen coevolution & Population Genetics (amortized for speed)
        if (state.tick % 10 === 0) {
            processMigration(aliveAgents, dt * 10);
            updateCoevolution(dt * 10);
        }
        if (state.tick % 50 === 0) {
            removeDeadAgents();
            updateFrameCache(true);
            aliveAgents = getAliveAgents();
            updatePatchStatistics(aliveAgents);
            updatePopulationGenetics(aliveAgents, dt * 50);
        }

        // Update sensors (closed-loop chemotaxis, prey, kin, viral, quorum signal)
        for (let i = 0; i < aliveAgents.length; i++) {
            const agent = aliveAgents[i];
            if (!agent.alive) continue;
            if (agent.body.sensors.length > 0 || (agent.genome.social?.communication?.signal_emission || 0) > 0.2) {
                const nearbyAgents = agent.body.sensors.length > 0
                    ? this.spatialHash.query(agent.position.x, agent.position.y, 100)
                    : [];
                updateSensors(agent, state.environment, nearbyAgents);
            }
        }

        // Age visual events
        ageVisualEvents();

        // Periodic stats, history, phylogeny & emergence order metrics
        if (state.tick % 100 === 0) {
            updateStats();
            recordHistory();
            samplePhylogeny(aliveAgents, state.tick);
            this.emergenceHistory.push(this.computeOrderMetrics());
            if (this.emergenceHistory.length > 1000) {
                this.emergenceHistory.shift();
            }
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
     * Compute quantitative "Emergence & Order" metrics measuring higher-order
     * organization emerging from lower-order initial proto-cells over time.
     */
    computeOrderMetrics() {
        const alive = state.agents.filter(a => a.alive);
        const n = alive.length;
        if (n === 0) {
            return {
                tick: state.tick,
                generation: state.generation,
                aliveCount: 0,
                meanComplexity: 0,
                meanNodes: 0,
                meanMotors: 0,
                meanSensors: 0,
                sensorimotorCoupling: 0,
                meanSpeed: 0,
                meanEfficiency: 0,
                meanFinAsymmetry: 0,
                trophicEntropy: 0,
                crisprPrevalence: 0,
                totalCrisprMemories: 0,
                plasmidPrevalence: 0,
                totalPlasmids: 0,
                socialOrderFraction: 0,
                orderIndex: 0
            };
        }

        let sumNodes = 0;
        let sumLinks = 0;
        let sumMotors = 0;
        let sumSensors = 0;
        let coupledAgents = 0;
        let sumSpeed = 0;
        let sumEff = 0;
        let sumAsym = 0;
        let asymCount = 0;
        let crisprCarriers = 0;
        let totalCrisprMemories = 0;
        let plasmidCarriers = 0;
        let totalPlasmids = 0;
        let socialAgents = 0;
        const guildCounts = new Map();

        for (let i = 0; i < n; i++) {
            const a = alive[i];
            const g = a.genome;
            sumNodes += g.nodes.length;
            sumLinks += g.links.length;
            sumMotors += g.motors.length;
            sumSensors += g.sensors.length;
            sumEff += g.metabolism.efficiency || 0;

            const spd = Math.hypot(a.velocity.x, a.velocity.y);
            if (Number.isFinite(spd)) sumSpeed += spd;

            let hasCoupled = false;
            for (let m = 0; m < g.motors.length; m++) {
                if (g.motors[m].sensor_modulation >= 0 && g.motors[m].sensor_modulation < g.sensors.length) {
                    hasCoupled = true;
                    break;
                }
            }
            if (hasCoupled) coupledAgents++;

            for (let l = 0; l < g.links.length; l++) {
                sumAsym += Math.abs(g.links[l].drag_asymmetry || 0);
                asymCount++;
            }

            const memCount = g.crispr?.memory?.length || 0;
            if (memCount > 0) {
                crisprCarriers++;
                totalCrisprMemories += memCount;
            }

            const pCount = g.hgt?.plasmids?.length || 0;
            if (pCount > 0) {
                plasmidCarriers++;
                totalPlasmids += pCount;
            }

            if ((a.cooperative_links?.length || 0) > 0 || a.symbiont || a.host) {
                socialAgents++;
            }

            // Classify ecological guild for Shannon diversity entropy
            const guild = (g.metabolism.carnivory || 0) > 0.35
                ? 'predator'
                : (g.metabolism.scavenging || 0) > 0.35
                    ? 'scavenger'
                    : (g.metabolism.primary_food || 'chem');
            guildCounts.set(guild, (guildCounts.get(guild) || 0) + 1);
        }

        // Shannon entropy of ecological guilds
        let trophicEntropy = 0;
        for (const count of guildCounts.values()) {
            const p = count / n;
            if (p > 0) trophicEntropy -= p * Math.log2(p);
        }

        const meanNodes = sumNodes / n;
        const meanLinks = sumLinks / n;
        const meanMotors = sumMotors / n;
        const meanSensors = sumSensors / n;
        const meanComplexity = meanNodes + meanLinks + meanMotors * 2 + meanSensors * 2.5;
        const sensorimotorCoupling = coupledAgents / n;
        const meanSpeed = sumSpeed / n;
        const meanEfficiency = sumEff / n;
        const meanFinAsymmetry = asymCount > 0 ? sumAsym / asymCount : 0;
        const crisprPrevalence = crisprCarriers / n;
        const plasmidPrevalence = plasmidCarriers / n;
        const socialOrderFraction = socialAgents / n;

        // Composite Emergent Order Index (captures structural, behavioral, immune, molecular & ecological order)
        const orderIndex =
            (meanComplexity - 6) * 0.4 +
            sensorimotorCoupling * 6.0 +
            Math.min(3, meanSpeed * 0.15) +
            meanEfficiency * 3.0 +
            trophicEntropy * 1.5 +
            crisprPrevalence * 4.0 +
            plasmidPrevalence * 2.0 +
            socialOrderFraction * 3.0;

        return {
            tick: state.tick,
            generation: state.generation,
            aliveCount: n,
            meanComplexity,
            meanNodes,
            meanMotors,
            meanSensors,
            sensorimotorCoupling,
            meanSpeed,
            meanEfficiency,
            meanFinAsymmetry,
            trophicEntropy,
            crisprPrevalence,
            totalCrisprMemories,
            plasmidPrevalence,
            totalPlasmids,
            socialOrderFraction,
            orderIndex
        };
    }

    /**
     * Return a compact quantitative summary of the current simulation state.
     */
    getSummary() {
        const alive = state.agents.filter(a => a.alive);
        let maxGenomeGen = 0;
        let nanAgents = 0;

        for (let i = 0; i < alive.length; i++) {
            const a = alive[i];
            if (!Number.isFinite(a.velocity.x) || !Number.isFinite(a.velocity.y) ||
                !Number.isFinite(a.position.x) || !Number.isFinite(a.position.y) || !Number.isFinite(a.energy)) {
                nanAgents++;
            }
            if ((a.genome.generation || 0) > maxGenomeGen) {
                maxGenomeGen = a.genome.generation || 0;
            }
        }

        const order = this.computeOrderMetrics();
        const metapop = getMetapopulationStats(alive);
        const coevo = getCoevolutionStats();
        const popGen = getPopulationGeneticsStats();
        const phylo = getPhylogenyData();

        return {
            seed: getSeed(),
            scenario: this.scenarioId,
            tick: state.tick,
            generation: state.generation,
            aliveCount: alive.length,
            speciesCount: state.stats.speciesCount,
            avgEnergy: state.stats.avgEnergy,
            avgFitness: state.stats.avgFitness,
            avgNodes: order.meanNodes,
            avgMotors: order.meanMotors,
            avgSensors: order.meanSensors,
            avgSpeed: order.meanSpeed,
            sensorimotorCoupling: order.sensorimotorCoupling,
            orderIndex: order.orderIndex,
            crisprMemories: order.totalCrisprMemories,
            totalPlasmids: order.totalPlasmids,
            maxGenomeGen,
            foodCount: state.foodParticles.length,
            corpseCount: state.corpses.length,
            virusCount: state.viruses.length,
            dnaCount: state.dnaFragments.length,
            cooperatingCount: state.cooperativeLinks.length,
            symbioticCount: state.symbioticPairs.length,
            metapopulationPatches: metapop?.totalPatches || 0,
            coevolutionIntensity: coevo?.armsRaceIntensity || 0,
            popGenTrackedSpecies: popGen?.speciesCount || 0,
            popGenEffectiveSize: Math.round(popGen?.totalEffectiveSize || 0),
            popGenDiversity: popGen?.avgGeneticDiversity || 0,
            totalClades: phylo.totalClades,
            activeClades: phylo.activeClades,
            speciationCount: phylo.speciationCount,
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

        for (let i = 0; i < state.agents.length; i++) {
            const a = state.agents[i];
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
