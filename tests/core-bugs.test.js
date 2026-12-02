import test from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { state, updateStats } from '../js/state.js';
import { SimulationEngine } from '../js/engine/simEngine.js';
import { getCompetitionStats } from '../js/systems/competition.js';
import * as EvolutionaryViz from '../js/rendering/evolutionaryVisualizationManager.js';

test('CONFIG separates PHYSICS_MAX_SPEED from SIM_MAX_SPEED with no duplicate MAX_SPEED', () => {
    assert.equal(CONFIG.PHYSICS_MAX_SPEED, 60);
    assert.equal(CONFIG.SIM_MAX_SPEED, 32);
    assert.equal('MAX_SPEED' in CONFIG, false);
});

test('Simulation runs 1500 ticks with zero NaNs, single generation increment, and valid competition stats', () => {
    const engine = new SimulationEngine({ seed: 1337 });
    engine.init({ seed: 1337, agentCount: 60, virusCount: 8, foodCount: 60 });
    const summary = engine.runTicks(1500);

    assert.equal(summary.nanAgents, 0, 'No agent should have NaN position, velocity, or energy');
    assert.ok(Number.isFinite(summary.avgSpeed), 'Average speed must be finite (no competition NaN)');
    assert.equal(summary.tick, 1500);
    assert.equal(
        summary.generation,
        Math.floor(1500 / CONFIG.TICKS_PER_GENERATION),
        'Generation must increment exactly once per TICKS_PER_GENERATION (no double increment)'
    );

    const compStats = getCompetitionStats();
    assert.ok(Number.isFinite(compStats.avgAggression), 'Competition avgAggression must be finite');
    assert.ok(compStats.avgAggression > 0 && compStats.avgAggression <= 1);

    updateStats();
    assert.ok(state.stats.totalResources > 0, 'totalResources must be computed from environment grid');
    assert.ok(state.stats.resourceFillRatio > 0 && state.stats.resourceFillRatio <= 1);
});

test('Engine reset restores clean tick=0 state and stays deterministic', () => {
    const engine = new SimulationEngine({ seed: 777 });
    engine.init({ seed: 777, agentCount: 30 });
    const hashInitial = engine.getStateHash();

    engine.runTicks(250);
    assert.equal(state.tick, 250);

    engine.reset({ seed: 777, agentCount: 30 });
    assert.equal(state.tick, 0);
    assert.equal(state.generation, 0);
    assert.equal(engine.getStateHash(), hashInitial);
});

test('Evolutionary visualizations default to clean microscope view (opt-in overlays & HUD)', () => {
    EvolutionaryViz.resetEvolutionaryVisualizations();
    const cfg = EvolutionaryViz.getVisualizationConfig();
    assert.deepEqual(cfg.activeVisualizations, []);
    assert.equal(cfg.showStatistics, false);
});
