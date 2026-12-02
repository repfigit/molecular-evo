import test from 'node:test';
import assert from 'node:assert/strict';

import { setSeed, random, getRNGState, setRNGState, createRNG } from '../js/utils/rng.js';
import { SimulationEngine } from '../js/engine/simEngine.js';

test('Mulberry32 PRNG reproduces identical sequences and supports state checkpointing', () => {
    setSeed(4242);
    const seqA = Array.from({ length: 20 }, () => random());
    const checkpoint = getRNGState();
    const tailA = Array.from({ length: 10 }, () => random());

    setSeed(4242);
    const seqB = Array.from({ length: 20 }, () => random());
    assert.deepEqual(seqA, seqB);

    setRNGState(checkpoint);
    const tailB = Array.from({ length: 10 }, () => random());
    assert.deepEqual(tailA, tailB);

    const r1 = createRNG('primordial-soup');
    const r2 = createRNG('primordial-soup');
    assert.equal(r1.random(), r2.random());
});

test('SimulationEngine is bit-exact deterministic for the same seed across consecutive runs', () => {
    const engine1 = new SimulationEngine({ seed: 2026 });
    engine1.init({ seed: 2026, agentCount: 40, virusCount: 6, foodCount: 40 });
    const summary1 = engine1.runTicks(400);
    const hash1 = engine1.getStateHash();

    const engine2 = new SimulationEngine({ seed: 2026 });
    engine2.init({ seed: 2026, agentCount: 40, virusCount: 6, foodCount: 40 });
    const summary2 = engine2.runTicks(400);
    const hash2 = engine2.getStateHash();

    assert.equal(hash1, hash2, 'Identical seeds must produce identical state hashes');
    assert.deepEqual(summary1, summary2, 'Identical seeds must produce identical summaries');

    // Different seed must diverge
    const engine3 = new SimulationEngine({ seed: 9999 });
    engine3.init({ seed: 9999, agentCount: 40, virusCount: 6, foodCount: 40 });
    engine3.runTicks(400);
    const hash3 = engine3.getStateHash();

    assert.notEqual(hash1, hash3, 'Different seeds must produce distinct trajectories');
});
