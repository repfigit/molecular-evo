/**
 * Curated Scientific Experiment Scenarios
 *
 * Each preset configures clean, reproducible initial conditions and selection
 * regimes while always resetting CONFIG to baseline defaults first so presets
 * never leak parameters across runs.
 */

import { CONFIG, cloneConfig } from '../config.js';

// Snapshot baseline default CONFIG on module load
const BASE_CONFIG = cloneConfig();

export const SCENARIOS = {
    'primordial-soup': {
        id: 'primordial-soup',
        name: 'Primordial Soup (Emergence)',
        description: 'Minimal 3-node proto-cells with zero sensors and zero CRISPR memory. Watch motility, chemotaxis, immunity, HGT, and social colonies emerge from scratch.',
        defaultSeed: 1337,
        initOptions: {
            primordial: true,
            agentCount: 100,
            virusCount: 15,
            foodCount: 100,
            patchCount: 4,
            plasmidSeedRate: 0.18
        },
        configOverrides: {}
    },
    'red-queen': {
        id: 'red-queen',
        name: 'Red Queen Viral Arms Race',
        description: 'Intense host-pathogen coevolution with active phages, rapid viral mutation, and strong pressure for CRISPR immunity, plasmids, and sexual recombination.',
        defaultSeed: 4040,
        initOptions: {
            primordial: true,
            agentCount: 110,
            virusCount: 30,
            foodCount: 110,
            patchCount: 4,
            plasmidSeedRate: 0.25
        },
        configOverrides: {
            ENABLE_VIRUSES: true,
            ENABLE_IMMUNITY: true,
            ENABLE_HGT: true,
            VIRUS_SPAWN_RATE: 0.015,
            VIRUS_INFECTION_RANGE: 44,
            VIRUS_MUTATION_RATE: 0.18,
            MAX_VIRUSES: 120,
            CRISPR_MEMORY_FORMATION_RATE: 0.4
        }
    },
    'archipelago': {
        id: 'archipelago',
        name: 'Archipelago Allopatric Speciation',
        description: '6 distinct climate patches with strong resource heterogeneity and barriers driving local adaptation, Fst divergence, and adaptive radiation.',
        defaultSeed: 7070,
        initOptions: {
            primordial: true,
            agentCount: 120,
            virusCount: 12,
            foodCount: 120,
            patchCount: 6,
            plasmidSeedRate: 0.18,
            founderClades: [101, 202, 303, 404]
        },
        configOverrides: {
            SPECIES_DISTANCE_THRESHOLD: 0.25,
            BASE_MUTATION_RATE: 0.1,
            POINT_MUTATION_RATE: 0.06,
            ENABLE_SEASONS: true
        }
    },
    'predator-prey': {
        id: 'predator-prey',
        name: 'Trophic Cascade & Predation',
        description: 'Patchy nutrient hotspots and heightened structural/predatory selection fostering motile hunters, evasive swimmers, and scavengers.',
        defaultSeed: 5150,
        initOptions: {
            primordial: false,
            agentCount: 110,
            virusCount: 10,
            foodCount: 90,
            patchCount: 4,
            plasmidSeedRate: 0.2
        },
        configOverrides: {
            ENABLE_PREDATION: true,
            CARNIVORY_ATTACK_RANGE: 26,
            CARNIVORY_SUCCESS_RATE_BASE: 0.42,
            CARNIVORY_ENERGY_EFFICIENCY: 0.18,
            ADD_MOTOR_RATE: 0.055,
            ADD_SENSOR_RATE: 0.06
        }
    },
    'toxin-hgt': {
        id: 'toxin-hgt',
        name: 'Toxin Crisis & Plasmid Rescue',
        description: 'Frequent environmental shocks and elevated horizontal gene transfer where conjugative resistance plasmids rescue stressed lineages.',
        defaultSeed: 8888,
        initOptions: {
            primordial: true,
            agentCount: 105,
            virusCount: 18,
            foodCount: 105,
            patchCount: 4,
            plasmidSeedRate: 0.35
        },
        configOverrides: {
            ENABLE_HGT: true,
            ENABLE_CATASTROPHES: true,
            CATASTROPHE_CHANCE: 0.0025,
            CONJUGATION_RANGE: 32,
            TRANSFORMATION_RATE: 0.12,
            TRANSFORMATION_RANGE: 36,
            PLASMID_LOSS_RATE: 0.01
        }
    }
};

/**
 * List all curated scenarios for UI dropdowns and CLI help
 */
export function getScenarioList() {
    return Object.values(SCENARIOS);
}

/**
 * Look up a scenario by ID (falls back to primordial-soup)
 */
export function getScenario(id) {
    return SCENARIOS[id] || SCENARIOS['primordial-soup'];
}

/**
 * Reset CONFIG to clean defaults and apply a scenario's overrides
 */
export function applyScenarioConfig(scenarioId) {
    const scenario = getScenario(scenarioId);
    const fresh = cloneConfigFromBase();
    for (const key of Object.keys(fresh)) {
        CONFIG[key] = fresh[key];
    }
    for (const [key, value] of Object.entries(scenario.configOverrides || {})) {
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            CONFIG[key] = { ...(CONFIG[key] || {}), ...value };
        } else {
            CONFIG[key] = value;
        }
    }
    return scenario;
}

/**
 * Return a deep copy of the original baseline CONFIG
 */
export function cloneConfigFromBase() {
    return JSON.parse(JSON.stringify(BASE_CONFIG));
}
