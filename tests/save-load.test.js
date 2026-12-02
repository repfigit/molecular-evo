import test from 'node:test';
import assert from 'node:assert/strict';

import { state, entityIndex } from '../js/state.js';
import { SimulationEngine } from '../js/engine/simEngine.js';
import { serializeState, deserializeState, SAVE_VERSION } from '../js/utils/history.js';
import { SpatialHash } from '../js/utils/spatial.js';
import { CONFIG } from '../js/config.js';

test('Lossless v2.0.0 save/load preserves entities, environment, RNG, and exact continuation', () => {
    const engine = new SimulationEngine({ seed: 31415 });
    engine.init({ seed: 31415, agentCount: 35, virusCount: 8, foodCount: 50 });
    engine.runTicks(200);

    const preSave = {
        tick: state.tick,
        generation: state.generation,
        agents: state.agents.length,
        food: state.foodParticles.length,
        corpses: state.corpses.length,
        viruses: state.viruses.length,
        season: state.currentSeason,
        weather: state.currentWeather,
        zones: state.environment.zones.length,
        barriers: state.environment.barriers.length
    };

    const snapshot = serializeState();
    assert.equal(snapshot.version, SAVE_VERSION);
    const json = JSON.stringify(snapshot);
    assert.ok(json.length > 1000, 'Snapshot should contain serialized simulation data');

    // Continue original run for 150 more ticks
    engine.runTicks(150);
    const expectedTick = state.tick;
    const expectedAlive = state.agents.filter(a => a.alive).length;
    const expectedGen = state.generation;
    const expectedHash = engine.getStateHash();

    // Restore snapshot into a fresh spatialHash and verify lossless fields
    const restoredHash = new SpatialHash(CONFIG.SPATIAL_CELL_SIZE);
    const ok = deserializeState(JSON.parse(json), restoredHash);
    assert.equal(ok, true);

    assert.equal(state.tick, preSave.tick);
    assert.equal(state.generation, preSave.generation);
    assert.equal(state.agents.length, preSave.agents);
    assert.equal(state.foodParticles.length, preSave.food, 'Food particles must survive roundtrip');
    assert.equal(state.corpses.length, preSave.corpses, 'Corpses must survive roundtrip');
    assert.equal(state.viruses.length, preSave.viruses, 'Viruses must survive roundtrip');
    assert.equal(state.currentSeason, preSave.season);
    assert.equal(state.currentWeather, preSave.weather);
    assert.equal(state.environment.zones.length, preSave.zones);
    assert.equal(state.environment.barriers.length, preSave.barriers);
    assert.equal(entityIndex.agents.size, preSave.agents, 'entityIndex.agents must be rebuilt on load');
    assert.equal(entityIndex.viruses.size, preSave.viruses, 'entityIndex.viruses must be rebuilt on load');

    // Continue restored simulation for 150 ticks using same engine
    engine.spatialHash = restoredHash;
    engine.runTicks(150);
    assert.equal(state.tick, expectedTick);
    assert.equal(state.generation, expectedGen);
    assert.equal(state.agents.filter(a => a.alive).length, expectedAlive, 'Post-load trajectory must match pre-save continuation');
    assert.equal(engine.getStateHash(), expectedHash, 'Post-load state hash must match uninterrupted continuation bit-for-bit');
});
