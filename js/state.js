/**
 * Global state management for the Molecular Evolution Simulator
 * Centralized state that all systems can read from and write to
 */

import { CONFIG } from './config.js';

/**
 * Entity index Maps for O(1) lookups by ID
 * These are maintained alongside the arrays for fast access
 */
export const entityIndex = {
    agents: new Map(),      // id -> agent
    viruses: new Map(),     // id -> virus
    dnaFragments: new Map() // id -> dnaFragment
};

/**
 * Set of agent IDs marked for removal - O(1) add/check/delete
 * Agents are added here when they die, then batch-removed during cleanup
 */
export const deadAgentIds = new Set();

/**
 * The main simulation state object
 */
export const state = {
    // === SIMULATION STATUS ===
    seed: CONFIG.DEFAULT_SEED,
    running: false,
    paused: true,
    speed: 1.0,
    tick: 0,
    generation: 0,
    lastTickTime: 0,
    deltaTime: 0,
    fps: 0,

    // === ENTITIES ===
    agents: [],
    viruses: [],
    dnaFragments: [],
    foodParticles: [],
    corpses: [],                         // Dead agent bodies that can be eaten
    nutrients: [],                       // Recycled nutrient particles from decay

    // === ENVIRONMENT ===
    environment: null,

    // === SEASONS & WEATHER ===
    currentSeason: 'spring',
    seasonProgress: 0,              // 0-1 progress through current season
    currentWeather: 'clear',
    weatherDuration: 0,             // Ticks remaining for current weather
    yearCount: 0,                   // How many full years have passed

    // === RELATIONSHIPS ===
    cooperativeLinks: [],
    symbioticPairs: [],

    // === SELECTION ===
    selectedEntity: null,
    selectedType: null,          // 'agent', 'virus', or null

    // === VIEW STATE ===
    camera: {
        x: CONFIG.WORLD_WIDTH / 2,
        y: CONFIG.WORLD_HEIGHT / 2,
        zoom: 1.0
    },
    overlayMode: CONFIG.DEFAULT_OVERLAY,
    agentColorMode: CONFIG.DEFAULT_AGENT_COLOR_MODE,
    showEnergyBars: false,

    // === VISUAL EFFECTS ===
    visualEvents: [],                // For rendering visual effects (HGT, infections, etc.)

    // === STATISTICS ===
    stats: {
        totalAgents: 0,
        speciesCount: 0,
        cooperatingCount: 0,
        symbioticCount: 0,
        infectedCount: 0,
        avgPlasmids: 0,
        avgFitness: 0,
        avgEnergy: 0,
        viralLoad: 0,
        dnaFragmentCount: 0,
        totalResources: 0,
        resourceFillRatio: 0,
        foodCount: 0,
        corpseCount: 0
    },

    // === HISTORY ===
    history: {
        population: [],
        speciesCount: [],
        avgFitness: [],
        events: []
    },

    // === EVENTS ===
    activeEvents: [],
    eventQueue: [],

    // === SPECIES TRACKING ===
    speciesMap: new Map(),           // species_marker -> species data
    speciesColors: new Map(),        // species_marker -> color

    // === HGT TRACKING ===
    hgtEvents: [],                   // Recent HGT events for visualization
    viralEvents: [],                 // Recent viral events

    // === PERFORMANCE ===
    physicsTime: 0,
    renderTime: 0,
    systemsTime: 0,

    // === CACHED CALCULATIONS (reset each tick) ===
    // These are populated once per update cycle to avoid redundant computations
    frameCache: {
        aliveAgents: null,      // Cached list of alive agents
        aliveCount: 0,          // Count of alive agents
        popDensity: 0,          // Population density ratio
        densityEffects: null,   // Cached density effects object
        speciesCounts: null,    // Cached Map<species_marker, count>
        speciesCountsTick: -1,
        lastTick: -1            // Tick when cache was last updated
    }
};

/**
 * Reset the simulation state to initial values
 */
export function resetState() {
    state.running = false;
    state.paused = true;
    state.speed = 1.0;
    state.tick = 0;
    state.generation = 0;
    state.lastTickTime = 0;
    state.deltaTime = 0;
    state.fps = 0;

    state.agents = [];
    state.viruses = [];
    state.dnaFragments = [];
    state.foodParticles = [];
    state.corpses = [];
    state.nutrients = [];

    state.environment = null;

    state.currentSeason = 'spring';
    state.seasonProgress = 0;
    state.currentWeather = 'clear';
    state.weatherDuration = 0;
    state.yearCount = 0;

    state.cooperativeLinks = [];
    state.symbioticPairs = [];

    state.selectedEntity = null;
    state.selectedType = null;

    state.camera = {
        x: CONFIG.WORLD_WIDTH / 2,
        y: CONFIG.WORLD_HEIGHT / 2,
        zoom: 1.0
    };
    state.overlayMode = CONFIG.DEFAULT_OVERLAY;
    state.agentColorMode = CONFIG.DEFAULT_AGENT_COLOR_MODE;
    state.showEnergyBars = false;
    state.visualEvents = [];

    state.stats = {
        totalAgents: 0,
        speciesCount: 0,
        cooperatingCount: 0,
        symbioticCount: 0,
        infectedCount: 0,
        avgPlasmids: 0,
        avgFitness: 0,
        avgEnergy: 0,
        viralLoad: 0,
        dnaFragmentCount: 0,
        totalResources: 0,
        resourceFillRatio: 0,
        foodCount: 0,
        corpseCount: 0
    };

    state.history = {
        population: [],
        speciesCount: [],
        avgFitness: [],
        events: []
    };

    state.activeEvents = [];
    state.eventQueue = [];

    state.speciesMap.clear();
    state.speciesColors.clear();

    state.hgtEvents = [];
    state.viralEvents = [];

    state.physicsTime = 0;
    state.renderTime = 0;
    state.systemsTime = 0;

    // Reset frame cache
    state.frameCache = {
        aliveAgents: null,
        aliveCount: 0,
        popDensity: 0,
        densityEffects: null,
        speciesCounts: null,
        speciesCountsTick: -1,
        lastTick: -1
    };

    // Clear entity indices
    entityIndex.agents.clear();
    entityIndex.viruses.clear();
    entityIndex.dnaFragments.clear();

    // Clear dead agent tracking
    deadAgentIds.clear();
}

/**
 * Update statistics from current state
 */
export function updateStats() {
    const agents = state.agents.filter(a => a.alive);

    state.stats.totalAgents = agents.length;

    // Count unique species
    const speciesSet = new Set(agents.map(a => a.genome.species_marker));
    state.stats.speciesCount = speciesSet.size;

    // Count social relationships
    state.stats.cooperatingCount = state.cooperativeLinks.length * 2;
    state.stats.symbioticCount = state.symbioticPairs.length * 2;

    // Count infected
    state.stats.infectedCount = agents.filter(a => a.infection).length;

    // Average plasmids, fitness, energy
    if (agents.length > 0) {
        const totalPlasmids = agents.reduce((sum, a) => sum + (a.genome.hgt?.plasmids?.length || 0), 0);
        state.stats.avgPlasmids = totalPlasmids / agents.length;

        const totalFitness = agents.reduce((sum, a) => sum + (a.fitness || 0), 0);
        state.stats.avgFitness = totalFitness / agents.length;

        const totalEnergy = agents.reduce((sum, a) => sum + (a.energy || 0), 0);
        state.stats.avgEnergy = totalEnergy / agents.length;
    } else {
        state.stats.avgPlasmids = 0;
        state.stats.avgFitness = 0;
        state.stats.avgEnergy = 0;
    }

    // Viral and DNA counts
    state.stats.viralLoad = state.viruses.length;
    state.stats.dnaFragmentCount = state.dnaFragments.length;
    state.stats.foodCount = state.foodParticles.length;
    state.stats.corpseCount = state.corpses.length;

    // Total resources from environment grid
    if (state.environment && state.environment.resources) {
        let total = 0;
        let cells = 0;
        const rows = state.environment.resources;
        for (let y = 0; y < rows.length; y++) {
            const row = rows[y];
            for (let x = 0; x < row.length; x++) {
                const cell = row[x];
                total += (cell.chemical_A || 0) + (cell.chemical_B || 0) + (cell.light || 0) + (cell.organic_matter || 0);
                cells++;
            }
        }
        state.stats.totalResources = total;
        const maxPossible = cells * 4 * (CONFIG.RESOURCE_MAX || 1.0);
        state.stats.resourceFillRatio = maxPossible > 0 ? Math.min(1, total / maxPossible) : 0;
    } else {
        state.stats.totalResources = 0;
        state.stats.resourceFillRatio = 0;
    }
}

/**
 * Record a history point
 */
export function recordHistory() {
    const maxHistoryLength = 1000;

    state.history.population.push({
        tick: state.tick,
        count: state.stats.totalAgents
    });

    state.history.speciesCount.push({
        tick: state.tick,
        count: state.stats.speciesCount
    });

    state.history.avgFitness.push({
        tick: state.tick,
        value: state.stats.avgFitness
    });

    // Trim history if too long
    if (state.history.population.length > maxHistoryLength) {
        state.history.population.shift();
        state.history.speciesCount.shift();
        state.history.avgFitness.shift();
    }
}

/**
 * Log an event to history
 */
export function logEvent(type, data) {
    const event = {
        type,
        tick: state.tick,
        generation: state.generation,
        time: Date.now(),
        data
    };

    state.history.events.push(event);

    // Keep only recent events
    if (state.history.events.length > 100) {
        state.history.events.shift();
    }

    if (CONFIG.DEBUG_LOG_EVENTS) {
        console.log(`[Event] ${type}:`, data);
    }

    return event;
}

/**
 * Add an HGT event for visualization
 */
export function addHGTEvent(type, donor, recipient, payload) {
    state.hgtEvents.push({
        type,
        donor: donor?.id,
        recipient: recipient?.id,
        donorPos: donor ? { x: donor.position.x, y: donor.position.y } : null,
        recipientPos: { x: recipient.position.x, y: recipient.position.y },
        payload,
        tick: state.tick,
        age: 0
    });

    // Keep only recent events
    if (state.hgtEvents.length > 50) {
        state.hgtEvents.shift();
    }
}

/**
 * Add a viral event for visualization
 */
export function addViralEvent(type, virus, host) {
    state.viralEvents.push({
        type,
        virusId: virus?.id,
        hostId: host?.id,
        position: { x: host.position.x, y: host.position.y },
        tick: state.tick,
        age: 0
    });

    // Keep only recent events
    if (state.viralEvents.length > 50) {
        state.viralEvents.shift();
    }
}

/**
 * Serialize state for saving
 */
export function serializeState() {
    return JSON.stringify({
        tick: state.tick,
        generation: state.generation,
        agents: state.agents,
        viruses: state.viruses,
        dnaFragments: state.dnaFragments,
        environment: state.environment,
        cooperativeLinks: state.cooperativeLinks.map(link => ({
            agent_a_id: link.agent_a.id,
            agent_b_id: link.agent_b.id,
            strength: link.strength,
            age: link.age
        })),
        symbioticPairs: state.symbioticPairs.map(pair => ({
            host_id: pair.host.id,
            symbiont_id: pair.symbiont.id,
            age: pair.age
        })),
        history: state.history,
        camera: state.camera,
        overlayMode: state.overlayMode,
        agentColorMode: state.agentColorMode
    });
}

/**
 * Deserialize state from saved data
 */
export function deserializeState(json) {
    try {
        const data = JSON.parse(json);

        resetState();

        state.tick = data.tick || 0;
        state.generation = data.generation || 0;
        state.agents = data.agents || [];
        state.viruses = data.viruses || [];
        state.dnaFragments = data.dnaFragments || [];
        state.environment = data.environment;
        state.history = data.history || state.history;
        state.camera = data.camera || state.camera;
        state.overlayMode = data.overlayMode || state.overlayMode;
        state.agentColorMode = data.agentColorMode || state.agentColorMode;

        // Rebuild agent map for relationship linking
        const agentMap = new Map();
        state.agents.forEach(a => agentMap.set(a.id, a));

        // Rebuild cooperative links
        if (data.cooperativeLinks) {
            state.cooperativeLinks = data.cooperativeLinks
                .filter(link => agentMap.has(link.agent_a_id) && agentMap.has(link.agent_b_id))
                .map(link => ({
                    agent_a: agentMap.get(link.agent_a_id),
                    agent_b: agentMap.get(link.agent_b_id),
                    strength: link.strength,
                    age: link.age
                }));
        }

        // Rebuild symbiotic pairs
        if (data.symbioticPairs) {
            state.symbioticPairs = data.symbioticPairs
                .filter(pair => agentMap.has(pair.host_id) && agentMap.has(pair.symbiont_id))
                .map(pair => ({
                    host: agentMap.get(pair.host_id),
                    symbiont: agentMap.get(pair.symbiont_id),
                    age: pair.age
                }));
        }

        // Rebuild entity indices for O(1) lookups
        rebuildEntityIndices();

        updateStats();

        return true;
    } catch (e) {
        console.error('Failed to deserialize state:', e);
        return false;
    }
}

/**
 * Get an agent by ID - O(1) lookup
 */
export function getAgentById(id) {
    return entityIndex.agents.get(id);
}

/**
 * Get a virus by ID - O(1) lookup
 */
export function getVirusById(id) {
    return entityIndex.viruses.get(id);
}

/**
 * Get a DNA fragment by ID - O(1) lookup
 */
export function getDnaFragmentById(id) {
    return entityIndex.dnaFragments.get(id);
}

/**
 * Add an agent to the simulation with proper indexing
 */
export function addAgent(agent) {
    state.agents.push(agent);
    entityIndex.agents.set(agent.id, agent);
    return agent;
}

/**
 * Add multiple agents efficiently
 */
export function addAgents(agents) {
    for (const agent of agents) {
        state.agents.push(agent);
        entityIndex.agents.set(agent.id, agent);
    }
}

/**
 * Remove an agent by ID with proper cleanup
 */
export function removeAgentById(id) {
    const agent = entityIndex.agents.get(id);
    if (!agent) return null;

    entityIndex.agents.delete(id);
    const idx = state.agents.indexOf(agent);
    if (idx !== -1) {
        state.agents.splice(idx, 1);
    }
    return agent;
}

/**
 * Add a virus to the simulation with proper indexing
 */
export function addVirus(virus) {
    state.viruses.push(virus);
    entityIndex.viruses.set(virus.id, virus);
    return virus;
}

/**
 * Remove a virus by ID
 */
export function removeVirusById(id) {
    const virus = entityIndex.viruses.get(id);
    if (!virus) return null;

    entityIndex.viruses.delete(id);
    const idx = state.viruses.indexOf(virus);
    if (idx !== -1) {
        state.viruses.splice(idx, 1);
    }
    return virus;
}

/**
 * Add a DNA fragment with proper indexing
 */
export function addDnaFragment(fragment) {
    state.dnaFragments.push(fragment);
    entityIndex.dnaFragments.set(fragment.id, fragment);
    return fragment;
}

/**
 * Remove a DNA fragment by ID
 */
export function removeDnaFragmentById(id) {
    const fragment = entityIndex.dnaFragments.get(id);
    if (!fragment) return null;

    entityIndex.dnaFragments.delete(id);
    const idx = state.dnaFragments.indexOf(fragment);
    if (idx !== -1) {
        state.dnaFragments.splice(idx, 1);
    }
    return fragment;
}

/**
 * Rebuild entity indices from arrays (used after deserialization)
 */
export function rebuildEntityIndices() {
    entityIndex.agents.clear();
    entityIndex.viruses.clear();
    entityIndex.dnaFragments.clear();

    for (const agent of state.agents) {
        entityIndex.agents.set(agent.id, agent);
    }
    for (const virus of state.viruses) {
        entityIndex.viruses.set(virus.id, virus);
    }
    for (const fragment of state.dnaFragments) {
        entityIndex.dnaFragments.set(fragment.id, fragment);
    }
}

/**
 * Mark an agent as dead for efficient batch removal - O(1)
 * Call this when an agent dies instead of immediately removing it
 */
export function markAgentDead(agent) {
    if (agent && agent.id) {
        agent.alive = false;
        deadAgentIds.add(agent.id);
    }
}

/**
 * Check if an agent is marked for removal - O(1)
 */
export function isAgentMarkedDead(agentId) {
    return deadAgentIds.has(agentId);
}

/**
 * Remove dead agents from the simulation
 * Uses the deadAgentIds Set for O(1) lookup instead of filtering entire array
 */
export function removeDeadAgents() {
    // If we have tracked dead agents, use that Set (O(k) where k = dead count)
    // Otherwise fall back to scanning (for agents that died without markAgentDead)
    const deadAgents = [];

    // Scan for any agents marked dead OR that should be dead
    // This handles both tracked deaths and untracked ones
    for (let i = state.agents.length - 1; i >= 0; i--) {
        const agent = state.agents[i];
        const isDead = deadAgentIds.has(agent.id) ||
                       !agent.alive ||
                       agent.energy <= CONFIG.DEATH_ENERGY_THRESHOLD;

        if (isDead) {
            deadAgents.push(agent);
            entityIndex.agents.delete(agent.id);
            // Swap with last element and pop - O(1) instead of splice O(n)
            state.agents[i] = state.agents[state.agents.length - 1];
            state.agents.pop();
        }
    }

    // Clear the dead agent tracking set
    deadAgentIds.clear();

    // Only filter relationships if we actually removed agents
    if (deadAgents.length > 0) {
        // Remove from cooperative links
        state.cooperativeLinks = state.cooperativeLinks.filter(link =>
            link.agent_a.alive && link.agent_b.alive
        );

        // Remove from symbiotic pairs
        state.symbioticPairs = state.symbioticPairs.filter(pair =>
            pair.host.alive && pair.symbiont.alive
        );
    }

    return deadAgents;
}

/**
 * Remove expired viruses
 */
export function removeDeadViruses() {
    const before = state.viruses.length;
    const deadViruses = state.viruses.filter(v => v.lifespan <= 0);

    // Remove from index
    for (const virus of deadViruses) {
        entityIndex.viruses.delete(virus.id);
    }

    state.viruses = state.viruses.filter(v => v.lifespan > 0);
    return before - state.viruses.length;
}

/**
 * Age visualization events (for fade-out effects)
 */
export function ageVisualEvents() {
    const maxAge = 60; // frames

    state.hgtEvents = state.hgtEvents.filter(e => {
        e.age++;
        return e.age < maxAge;
    });

    state.viralEvents = state.viralEvents.filter(e => {
        e.age++;
        return e.age < maxAge;
    });

    // Age visual event notifications
    state.visualEvents = state.visualEvents.filter(e => {
        e.age++;
        return e.age < (e.duration || maxAge);
    });
}

// ============================================================================
// FRAME CACHE HELPERS - Avoid redundant calculations each update cycle
// ============================================================================

/**
 * Update the frame cache with alive agents - call ONCE at start of update()
 * This eliminates 8+ redundant filter operations per frame
 */
export function updateFrameCache(force = false) {
    if (!force && state.frameCache.lastTick === state.tick) {
        return; // Already updated this tick
    }

    const aliveAgents = state.agents.filter(a => a.alive);
    const aliveCount = aliveAgents.length;

    state.frameCache.aliveAgents = aliveAgents;
    state.frameCache.aliveCount = aliveCount;
    state.frameCache.popDensity = aliveCount / CONFIG.TARGET_POPULATION;
    state.frameCache.densityEffects = null; // Will be calculated on demand
    state.frameCache.speciesCounts = null;
    state.frameCache.speciesCountsTick = -1;
    state.frameCache.lastTick = state.tick;
}

/**
 * Get cached alive agents - O(1) after first call per tick
 */
export function getAliveAgents() {
    if (state.frameCache.lastTick !== state.tick) {
        updateFrameCache();
    }
    return state.frameCache.aliveAgents;
}

/**
 * Get cached alive count - O(1)
 */
export function getAliveCount() {
    if (state.frameCache.lastTick !== state.tick) {
        updateFrameCache();
    }
    return state.frameCache.aliveCount;
}

/**
 * Get cached population density - O(1)
 */
export function getPopDensity() {
    if (state.frameCache.lastTick !== state.tick) {
        updateFrameCache();
    }
    return state.frameCache.popDensity;
}
