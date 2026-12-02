/**
 * History and Save/Load Utilities
 *
 * Handles lossless, compact simulation state serialization, deserialization,
 * and history tracking for replays, deterministic continuation, and analysis.
 */

import { CONFIG } from '../config.js';
import {
    state,
    resetState,
    entityIndex,
    updateFrameCache,
    updateStats
} from '../state.js';
import { createAgent } from '../core/agent.js';
import { updateSpeciesTracking } from '../core/species.js';
import { serializePhylogeny, restorePhylogeny } from '../core/phylogeny.js';
import { getSeed, getRNGState, setSeed, setRNGState } from './rng.js';
import { RingBuffer } from './ringbuffer.js';
import { setEnvironmentalZones, setGeographicBarriers } from '../systems/environment.js';
import { getHotspots, setHotspots } from '../systems/food.js';
import { resetPhysics } from '../systems/physics.js';
import { resetCompetition } from '../systems/competition.js';
import { resetCooperation } from '../systems/cooperation.js';
import { resetPredation } from '../systems/predation.js';
import { resetEvents } from '../systems/events.js';
import { resetCoevolution } from '../systems/coevolution.js';
import { resetMetapopulation, initializeHabitatPatches, getHabitatPatches, setHabitatPatches } from '../systems/metapopulation.js';
import { resetPopulationGenetics } from '../systems/population-genetics.js';

export const SAVE_VERSION = '2.0.0';

function deepClone(obj) {
    if (obj === null || obj === undefined || typeof obj !== 'object') return obj;
    return JSON.parse(JSON.stringify(obj));
}

function round4(n) {
    return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : 0;
}

function serializePlasticity(plasticity) {
    if (!plasticity) return null;
    const out = deepClone(plasticity);
    const rb = plasticity.recent_energy_intake;
    if (rb && typeof rb.get === 'function') {
        const items = [];
        for (let i = 0; i < rb.size; i++) {
            items.push(rb.get(i));
        }
        out.recent_energy_intake = { capacity: rb.capacity, items };
    }
    return out;
}

function deserializePlasticity(data) {
    const out = deepClone(data);
    const saved = data.recent_energy_intake;
    const capacity = saved?.capacity || 100;
    const rb = new RingBuffer(capacity);
    if (saved && Array.isArray(saved.items)) {
        for (const val of saved.items) rb.push(val);
    } else if (saved && Array.isArray(saved.buffer)) {
        for (let i = 0; i < (saved.size || 0); i++) {
            const idx = ((saved.head || 0) - (saved.size || 0) + i + capacity) % capacity;
            rb.push(saved.buffer[idx]);
        }
    }
    out.recent_energy_intake = rb;
    return out;
}

function serializeLearning(learning) {
    if (!learning) return null;
    const out = deepClone(learning);
    if (learning.spatial_map instanceof Map) {
        out.spatial_map = Array.from(learning.spatial_map.entries());
    }
    return out;
}

function deserializeLearning(data) {
    const out = deepClone(data);
    if (Array.isArray(data.spatial_map)) {
        out.spatial_map = new Map(data.spatial_map);
    } else {
        out.spatial_map = new Map();
    }
    return out;
}

/**
 * Simulation snapshot for history
 */
export class SimulationSnapshot {
    constructor() {
        this.tick = 0;
        this.generation = 0;
        this.timestamp = Date.now();
        this.agentCount = 0;
        this.speciesCount = 0;
        this.avgFitness = 0;
        this.avgEnergy = 0;
    }

    static capture() {
        const snapshot = new SimulationSnapshot();
        snapshot.tick = state.tick;
        snapshot.generation = state.generation;
        snapshot.agentCount = state.agents.filter(a => a.alive).length;
        snapshot.speciesCount = state.stats.speciesCount;
        snapshot.avgFitness = state.stats.avgFitness;
        snapshot.avgEnergy = state.stats.avgEnergy;
        return snapshot;
    }
}

/**
 * History manager for tracking simulation over time
 */
export class HistoryManager {
    constructor(maxSnapshots = 1000) {
        this.snapshots = [];
        this.maxSnapshots = maxSnapshots;
        this.snapshotInterval = 100;
    }

    update() {
        if (state.tick % this.snapshotInterval === 0) {
            this.addSnapshot(SimulationSnapshot.capture());
        }
    }

    addSnapshot(snapshot) {
        this.snapshots.push(snapshot);
        if (this.snapshots.length > this.maxSnapshots) {
            this.snapshots.shift();
        }
    }

    getPopulationHistory() {
        return this.snapshots.map(s => ({ tick: s.tick, count: s.agentCount }));
    }

    getFitnessHistory() {
        return this.snapshots.map(s => ({ tick: s.tick, value: s.avgFitness }));
    }

    getSpeciesHistory() {
        return this.snapshots.map(s => ({ tick: s.tick, count: s.speciesCount }));
    }

    clear() {
        this.snapshots = [];
    }

    toJSON() {
        return {
            snapshots: this.snapshots,
            maxSnapshots: this.maxSnapshots,
            snapshotInterval: this.snapshotInterval
        };
    }

    fromJSON(data) {
        this.snapshots = data.snapshots || [];
        this.maxSnapshots = data.maxSnapshots || 1000;
        this.snapshotInterval = data.snapshotInterval || 100;
    }
}

/**
 * Serialize the full simulation state to a compact, lossless JSON-compatible object.
 */
export function serializeState() {
    return {
        version: SAVE_VERSION,
        timestamp: Date.now(),
        rng: getRNGState(),
        config: { ...CONFIG },
        state: {
            seed: state.seed ?? getSeed(),
            scenarioId: state.scenarioId || 'primordial-soup',
            tick: state.tick,
            generation: state.generation,
            speed: state.speed,
            currentSeason: state.currentSeason,
            seasonProgress: state.seasonProgress,
            currentWeather: state.currentWeather,
            weatherDuration: state.weatherDuration,
            yearCount: state.yearCount,
            agents: state.agents.map(serializeAgent),
            viruses: state.viruses.map(serializeVirus),
            dnaFragments: state.dnaFragments.map(serializeDNAFragment),
            foodParticles: state.foodParticles.map(f => ({ ...f, position: { ...f.position } })),
            foodHotspots: getHotspots(),
            corpses: state.corpses.map(c => deepClone(c)),
            nutrients: (state.nutrients || []).map(n => ({ ...n, position: { ...n.position } })),
            cooperativeLinks: state.cooperativeLinks.map(link => ({
                agentAId: link.agent_a?.id || link.agent_a_id || null,
                agentBId: link.agent_b?.id || link.agent_b_id || null,
                strength: link.strength ?? 1,
                age: link.age ?? 0,
                rest_length: link.rest_length
            })),
            symbioticPairs: state.symbioticPairs.map(pair => ({
                hostId: pair.host?.id || pair.host_id || null,
                symbiontId: pair.symbiont?.id || pair.symbiont_id || null,
                benefit_type: pair.benefit_type || pair.benefitType,
                strength: pair.strength ?? 1,
                age: pair.age ?? 0
            })),
            environment: serializeEnvironment(),
            metapopulationPatches: (getHabitatPatches() || []).map(p => {
                const copy = deepClone(p);
                copy.species_composition_entries = p.species_composition instanceof Map
                    ? Array.from(p.species_composition.entries())
                    : [];
                delete copy.species_composition;
                return copy;
            }),
            activeEvents: deepClone(state.activeEvents || []),
            eventQueue: deepClone(state.eventQueue || []),
            history: deepClone(state.history),
            phylogeny: serializePhylogeny(),
            stats: { ...state.stats }
        }
    };
}

/**
 * Serialize an agent including full genome and soft-body physics state
 */
function serializeAgent(agent) {
    return {
        id: agent.id,
        alive: agent.alive,
        age: agent.age,
        energy: agent.energy,
        fitness: agent.fitness,
        total_energy_gathered: agent.total_energy_gathered || 0,
        position: { x: agent.position.x, y: agent.position.y },
        velocity: { x: agent.velocity?.x || 0, y: agent.velocity?.y || 0 },
        startPosition: agent.startPosition ? { x: agent.startPosition.x, y: agent.startPosition.y } : null,
        bodyState: {
            nodes: agent.body.nodes.map(n => ({
                x: n.position.x,
                y: n.position.y,
                vx: n.velocity.x,
                vy: n.velocity.y,
                touching: !!n.touching_surface
            })),
            linkTargets: agent.body.links.map(l => l.target_length),
            motorPhases: agent.body.motors.map(m => m.current_phase),
            sensorValues: agent.body.sensors.map(s => ({ v: s.current_value || 0, dx: s.dir_x || 0, dy: s.dir_y || 0 }))
        },
        genome: deepClone(agent.genome),
        plasticity: serializePlasticity(agent.plasticity),
        learning: serializeLearning(agent.learning),
        lineage: agent.lineage ? deepClone(agent.lineage) : null,
        maternal_immunity: agent.maternal_immunity ? deepClone(agent.maternal_immunity) : null,
        immune_state: agent.immune_state ? deepClone(agent.immune_state) : null,
        infection: agent.infection ? deepClone(agent.infection) : null,
        offspring_count: agent.offspring_count || 0,
        territorial: agent.territorial || false,
        territory_center: agent.territory_center ? { ...agent.territory_center } : null,
        mutation_boost: agent.mutation_boost || 1,
        predation_cooldown: agent.predation_cooldown || 0,
        handling_timer: agent.handling_timer || 0,
        successful_transfers: agent.successful_transfers || 0,
        grn_metabolism_modifier: agent.grn_metabolism_modifier || 1.0,
        grn_aggression_modifier: agent.grn_aggression_modifier || 1.0,
        grn_cooperation_modifier: agent.grn_cooperation_modifier || 1.0,
        grn_reproduction_modifier: agent.grn_reproduction_modifier || 1.0
    };
}

/**
 * Serialize virus
 */
function serializeVirus(virus) {
    return {
        id: virus.id,
        position: { x: virus.position.x, y: virus.position.y },
        velocity: { x: virus.velocity?.x || 0, y: virus.velocity?.y || 0 },
        genome: deepClone(virus.genome),
        stage: virus.stage,
        host_id: virus.host_id || virus.host?.id || null,
        age: virus.age || 0,
        lifespan: virus.lifespan ?? CONFIG.VIRUS_MAX_LIFESPAN,
        infectionProgress: virus.infectionProgress || 0,
        transducedGenes: virus.transducedGenes ? deepClone(virus.transducedGenes) : null,
        strain: virus.strain || virus.genome?.strain || null
    };
}

/**
 * Serialize DNA fragment
 */
function serializeDNAFragment(fragment) {
    return deepClone(fragment);
}

/**
 * Compactly serialize environment grid & metadata
 */
function serializeEnvironment() {
    const env = state.environment;
    if (!env) return null;

    // Pack 4 resource channels into compact rounded flat arrays to save ~70% JSON size
    const totalCells = env.rows * env.cols;
    const chemA = new Array(totalCells);
    const chemB = new Array(totalCells);
    const light = new Array(totalCells);
    const organic = new Array(totalCells);
    let idx = 0;
    for (let y = 0; y < env.rows; y++) {
        const row = env.resources[y];
        for (let x = 0; x < env.cols; x++) {
            const cell = row[x];
            chemA[idx] = cell.chemical_A || 0;
            chemB[idx] = cell.chemical_B || 0;
            light[idx] = cell.light || 0;
            organic[idx] = cell.organic_matter || 0;
            idx++;
        }
    }

    return {
        width: env.width,
        height: env.height,
        temperature: env.temperature,
        viscosity: env.viscosity,
        time: env.time || 0,
        generation: env.generation || 0,
        current: env.current ? { ...env.current } : { x: 0, y: 0 },
        rows: env.rows,
        cols: env.cols,
        cellSize: env.cellSize,
        resourcesPacked: { chemA, chemB, light, organic },
        signalGrid: env.signalGrid ? Array.from(env.signalGrid) : null,
        toxicZones: (env.toxicZones || []).map(z => deepClone(z)),
        resourceSpots: (env.resourceSpots || []).map(s => deepClone(s)),
        zones: (env.zones || []).map(z => deepClone(z)),
        barriers: (env.barriers || []).map(b => deepClone(b))
    };
}

/**
 * Deserialize and restore simulation state cleanly (supports v2.0.0 and legacy v1.0.0)
 */
export function deserializeState(data, spatialHash) {
    if (!data || !data.state) {
        throw new Error('Invalid save file format');
    }

    const s = data.state;

    // Reset global and module-level runtime state first
    resetPhysics();
    resetCompetition();
    resetCooperation();
    resetPredation();
    resetEvents();
    resetCoevolution();
    resetMetapopulation();
    resetPopulationGenetics();
    resetState();
    if (spatialHash) {
        spatialHash.clear();
    }

    // Restore seed & PRNG state
    if (data.rng && typeof data.rng.state === 'number') {
        setRNGState(data.rng);
        state.seed = data.rng.seed ?? s.seed ?? CONFIG.DEFAULT_SEED;
    } else if (typeof s.seed === 'number') {
        state.seed = setSeed(s.seed);
    }

    // Restore basic counters & climate
    state.scenarioId = s.scenarioId || 'primordial-soup';
    state.tick = s.tick || 0;
    state.generation = s.generation || 0;
    state.speed = s.speed || 1;
    state.currentSeason = s.currentSeason || 'spring';
    state.seasonProgress = s.seasonProgress || 0;
    state.currentWeather = s.currentWeather || 'clear';
    state.weatherDuration = s.weatherDuration || 0;
    state.yearCount = s.yearCount || 0;

    // Restore environment (including zones & barriers)
    if (s.environment) {
        state.environment = deserializeEnvironment(s.environment);
        setEnvironmentalZones(state.environment.zones || []);
        setGeographicBarriers(state.environment.barriers || []);
    }

    // Restore food particles, hotspots, and corpses
    state.foodParticles = (s.foodParticles || []).map(f => ({ ...f, position: { ...f.position } }));
    if (Array.isArray(s.foodHotspots)) {
        setHotspots(s.foodHotspots);
    }
    state.corpses = (s.corpses || []).map(c => deepClone(c));
    state.nutrients = (s.nutrients || []).map(n => ({ ...n, position: { ...n.position } }));

    // Restore agents & rebuild entityIndex + spatialHash
    const agentMap = new Map();
    entityIndex.agents.clear();
    state.agents = (s.agents || []).map(agentData => {
        const agent = deserializeAgent(agentData);
        agentMap.set(agent.id, agent);
        entityIndex.agents.set(agent.id, agent);
        if (agent.alive && spatialHash) {
            spatialHash.insert(agent);
        }
        return agent;
    });

    // Restore cooperative links (v2 state-level + legacy agent-level)
    state.cooperativeLinks = [];
    for (const linkData of (s.cooperativeLinks || [])) {
        const agentA = agentMap.get(linkData.agentAId);
        const agentB = agentMap.get(linkData.agentBId);
        if (agentA && agentB) {
            const link = {
                agent_a: agentA,
                agent_b: agentB,
                strength: linkData.strength ?? 1,
                age: linkData.age ?? 0,
                rest_length: linkData.rest_length ?? 20
            };
            state.cooperativeLinks.push(link);
            agentA.cooperative_links = agentA.cooperative_links || [];
            agentB.cooperative_links = agentB.cooperative_links || [];
            agentA.cooperative_links.push({ partner_id: agentB.id, partner: agentB, strength: link.strength, age: link.age });
            agentB.cooperative_links.push({ partner_id: agentA.id, partner: agentA, strength: link.strength, age: link.age });
        }
    }

    // Restore symbiotic pairs
    state.symbioticPairs = [];
    for (const pairData of (s.symbioticPairs || [])) {
        const host = agentMap.get(pairData.hostId);
        const symbiont = agentMap.get(pairData.symbiontId);
        if (host && symbiont) {
            host.symbiont = symbiont.id;
            symbiont.host = host.id;
            state.symbioticPairs.push({
                host_id: host.id,
                symbiont_id: symbiont.id,
                host,
                symbiont,
                benefit_type: pairData.benefit_type,
                strength: pairData.strength ?? 1,
                age: pairData.age ?? 0
            });
        }
    }

    // Restore viruses & rebuild virus index
    entityIndex.viruses.clear();
    state.viruses = (s.viruses || []).map(virusData => {
        const virus = deserializeVirus(virusData);
        if (virus.host_id) {
            virus.host = agentMap.get(virus.host_id) || null;
        }
        entityIndex.viruses.set(virus.id, virus);
        return virus;
    });

    // Restore DNA fragments & rebuild DNA index
    entityIndex.dnaFragments.clear();
    state.dnaFragments = (s.dnaFragments || []).map(fragData => {
        const frag = deepClone(fragData);
        if (frag.id) {
            entityIndex.dnaFragments.set(frag.id, frag);
        }
        return frag;
    });

    // Restore events & history
    state.activeEvents = deepClone(s.activeEvents || []);
    state.eventQueue = deepClone(s.eventQueue || []);
    state.history = s.history
        ? deepClone(s.history)
        : { population: [], speciesCount: [], avgFitness: [], events: [] };

    // Rebuild species tracking, metapopulation patches, frame cache, and stats
    if (Array.isArray(s.metapopulationPatches) && s.metapopulationPatches.length > 0) {
        setHabitatPatches(s.metapopulationPatches);
    } else {
        initializeHabitatPatches();
    }
    restorePhylogeny(s.phylogeny);
    updateSpeciesTracking(state.agents);
    updateFrameCache(true);
    updateStats();

    // Restore PRNG state LAST so createAgent() / updateSpeciesTracking() during
    // deserialization cannot advance the saved RNG stream
    if (data.rng && typeof data.rng.state === 'number') {
        setRNGState(data.rng);
        state.seed = data.rng.seed ?? s.seed ?? CONFIG.DEFAULT_SEED;
    } else if (typeof s.seed === 'number') {
        state.seed = setSeed(s.seed);
    }

    return true;
}

/**
 * Deserialize agent and restore exact soft-body node/motor physics state
 */
function deserializeAgent(data) {
    const agent = createAgent(deepClone(data.genome), {
        position: { x: data.position.x, y: data.position.y }
    });

    agent.id = data.id;
    agent.alive = data.alive;
    agent.age = data.age || 0;
    agent.energy = data.energy;
    agent.fitness = data.fitness || 0;
    agent.total_energy_gathered = data.total_energy_gathered || 0;
    agent.position.x = data.position.x;
    agent.position.y = data.position.y;
    if (data.velocity) {
        agent.velocity.x = data.velocity.x;
        agent.velocity.y = data.velocity.y;
    }
    if (data.startPosition) {
        agent.startPosition = { x: data.startPosition.x, y: data.startPosition.y };
    }

    // Restore exact physics node positions/velocities & motor phases for deterministic continuation
    if (data.bodyState) {
        const savedNodes = data.bodyState.nodes || [];
        for (let i = 0; i < Math.min(savedNodes.length, agent.body.nodes.length); i++) {
            agent.body.nodes[i].position.x = savedNodes[i].x;
            agent.body.nodes[i].position.y = savedNodes[i].y;
            agent.body.nodes[i].velocity.x = savedNodes[i].vx;
            agent.body.nodes[i].velocity.y = savedNodes[i].vy;
            agent.body.nodes[i].touching_surface = !!savedNodes[i].touching;
        }
        const savedTargets = data.bodyState.linkTargets || [];
        for (let i = 0; i < Math.min(savedTargets.length, agent.body.links.length); i++) {
            agent.body.links[i].target_length = savedTargets[i];
        }
        const savedPhases = data.bodyState.motorPhases || [];
        for (let i = 0; i < Math.min(savedPhases.length, agent.body.motors.length); i++) {
            agent.body.motors[i].current_phase = savedPhases[i];
        }
        const savedSensors = data.bodyState.sensorValues || [];
        for (let i = 0; i < Math.min(savedSensors.length, agent.body.sensors.length); i++) {
            const sv = savedSensors[i];
            if (typeof sv === 'object' && sv !== null) {
                agent.body.sensors[i].current_value = sv.v || 0;
                agent.body.sensors[i].dir_x = sv.dx || 0;
                agent.body.sensors[i].dir_y = sv.dy || 0;
            } else {
                agent.body.sensors[i].current_value = sv || 0;
            }
        }
    }

    if (data.plasticity) agent.plasticity = deserializePlasticity(data.plasticity);
    if (data.learning) agent.learning = deserializeLearning(data.learning);
    if (data.lineage) agent.lineage = deepClone(data.lineage);
    if (data.maternal_immunity) agent.maternal_immunity = deepClone(data.maternal_immunity);
    if (data.immune_state) agent.immune_state = deepClone(data.immune_state);
    agent.infection = data.infection ? deepClone(data.infection) : null;
    agent.offspring_count = data.offspring_count || 0;
    agent.territorial = data.territorial || false;
    agent.territory_center = data.territory_center ? { ...data.territory_center } : null;
    agent.mutation_boost = data.mutation_boost || 1;
    agent.predation_cooldown = data.predation_cooldown || 0;
    agent.handling_timer = data.handling_timer || 0;
    agent.successful_transfers = data.successful_transfers || 0;
    agent.grn_metabolism_modifier = data.grn_metabolism_modifier ?? 1.0;
    agent.grn_aggression_modifier = data.grn_aggression_modifier ?? 1.0;
    agent.grn_cooperation_modifier = data.grn_cooperation_modifier ?? 1.0;
    agent.grn_reproduction_modifier = data.grn_reproduction_modifier ?? 1.0;

    return agent;
}

/**
 * Deserialize virus
 */
function deserializeVirus(data) {
    return {
        id: data.id,
        position: { x: data.position.x, y: data.position.y },
        velocity: { x: data.velocity?.x || 0, y: data.velocity?.y || 0 },
        genome: deepClone(data.genome),
        stage: data.stage,
        host_id: data.host_id || data.hostId || null,
        host: null,
        age: data.age || 0,
        lifespan: data.lifespan ?? CONFIG.VIRUS_MAX_LIFESPAN,
        infectionProgress: data.infectionProgress || 0,
        transducedGenes: data.transducedGenes ? deepClone(data.transducedGenes) : null,
        strain: data.strain || data.genome?.strain || null
    };
}

/**
 * Deserialize environment (supports packed v2 arrays and legacy v1 2D grids)
 */
function deserializeEnvironment(data) {
    let resources;
    if (data.resourcesPacked) {
        const { chemA, chemB, light, organic } = data.resourcesPacked;
        resources = [];
        let idx = 0;
        for (let y = 0; y < data.rows; y++) {
            const row = [];
            for (let x = 0; x < data.cols; x++) {
                row.push({
                    chemical_A: chemA[idx] ?? 0,
                    chemical_B: chemB[idx] ?? 0,
                    light: light[idx] ?? 0,
                    organic_matter: organic[idx] ?? 0
                });
                idx++;
            }
            resources.push(row);
        }
    } else {
        resources = deepClone(data.resources || []);
    }

    return {
        width: data.width || CONFIG.WORLD_WIDTH,
        height: data.height || CONFIG.WORLD_HEIGHT,
        temperature: data.temperature ?? CONFIG.TEMPERATURE_CYCLE_BASE,
        viscosity: data.viscosity ?? CONFIG.VISCOSITY_BASE,
        time: data.time || 0,
        generation: data.generation || 0,
        current: data.current ? { ...data.current } : { x: 0, y: 0 },
        rows: data.rows,
        cols: data.cols,
        cellSize: data.cellSize || CONFIG.ENVIRONMENT_CELL_SIZE,
        resources,
        signalGrid: Array.isArray(data.signalGrid) ? new Float32Array(data.signalGrid) : new Float32Array(data.rows * data.cols),
        signalScratch: new Float32Array(data.rows * data.cols),
        toxicZones: (data.toxicZones || []).map(z => deepClone(z)),
        resourceSpots: (data.resourceSpots || []).map(s => deepClone(s)),
        zones: (data.zones || []).map(z => deepClone(z)),
        barriers: (data.barriers || []).map(b => deepClone(b))
    };
}

/**
 * Create downloadable save file
 */
export function downloadSaveFile(filename = null) {
    const data = serializeState();
    const json = JSON.stringify(data);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = filename || `molecular-evolution-${formatTimestamp(data.timestamp)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    return true;
}

/**
 * Load save file from File object
 */
export async function loadSaveFile(file, spatialHash) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const data = JSON.parse(e.target.result);
                deserializeState(data, spatialHash);
                resolve(data);
            } catch (err) {
                reject(new Error(`Failed to parse save file: ${err.message}`));
            }
        };

        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsText(file);
    });
}

function formatTimestamp(timestamp) {
    const date = new Date(timestamp);
    return date.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

/**
 * Get save file metadata without full load
 */
export async function getSaveFileInfo(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const data = JSON.parse(e.target.result);
                resolve({
                    version: data.version,
                    timestamp: data.timestamp,
                    seed: data.state?.seed ?? data.rng?.seed,
                    tick: data.state?.tick,
                    generation: data.state?.generation,
                    agentCount: data.state?.agents?.length || 0,
                    virusCount: data.state?.viruses?.length || 0
                });
            } catch (err) {
                reject(new Error('Invalid save file'));
            }
        };

        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsText(file);
    });
}

/**
 * Auto-save manager
 */
export class AutoSaveManager {
    constructor(intervalMinutes = 5) {
        this.interval = intervalMinutes * 60 * 1000;
        this.lastSave = Date.now();
        this.enabled = false;
        this.maxAutoSaves = 3;
    }

    enable() {
        this.enabled = true;
        this.lastSave = Date.now();
    }

    disable() {
        this.enabled = false;
    }

    checkAutoSave() {
        if (!this.enabled) return false;
        const now = Date.now();
        if (now - this.lastSave >= this.interval) {
            this.lastSave = now;
            return true;
        }
        return false;
    }

    performAutoSave() {
        try {
            const data = serializeState();
            const key = `autosave-${Date.now()}`;
            localStorage.setItem(key, JSON.stringify(data));
            this.cleanOldAutoSaves();
            return true;
        } catch (err) {
            console.error('Auto-save failed:', err);
            return false;
        }
    }

    cleanOldAutoSaves() {
        const keys = Object.keys(localStorage)
            .filter(k => k.startsWith('autosave-'))
            .sort()
            .reverse();

        while (keys.length > this.maxAutoSaves) {
            const oldKey = keys.pop();
            localStorage.removeItem(oldKey);
        }
    }

    getAutoSaves() {
        return Object.keys(localStorage)
            .filter(k => k.startsWith('autosave-'))
            .map(k => {
                try {
                    const data = JSON.parse(localStorage.getItem(k));
                    return {
                        key: k,
                        timestamp: data.timestamp,
                        tick: data.state?.tick,
                        generation: data.state?.generation
                    };
                } catch {
                    return null;
                }
            })
            .filter(Boolean)
            .sort((a, b) => b.timestamp - a.timestamp);
    }

    loadAutoSave(key, spatialHash) {
        try {
            const json = localStorage.getItem(key);
            if (!json) throw new Error('Auto-save not found');
            const data = JSON.parse(json);
            deserializeState(data, spatialHash);
            return data;
        } catch (err) {
            console.error('Failed to load auto-save:', err);
            throw err;
        }
    }
}
