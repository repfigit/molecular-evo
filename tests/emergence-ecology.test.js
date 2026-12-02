import test from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { state } from '../js/state.js';
import { SimulationEngine } from '../js/engine/simEngine.js';

function runEmergenceTrial(seed, ticks = 3500) {
    const engine = new SimulationEngine({ seed });
    engine.init({ seed });
    const initial = engine.computeOrderMetrics();
    const events = {};
    let maxViruses = 0;
    let maxCoop = 0;
    let maxSym = 0;
    let maxDna = 0;

    for (let t = 1; t <= ticks; t++) {
        const prevLast = state.history.events[state.history.events.length - 1];
        engine.step();
        const evs = state.history.events;
        for (let i = evs.length - 1; i >= 0; i--) {
            if (evs[i] === prevLast || evs[i].tick < state.tick) break;
            events[evs[i].type] = (events[evs[i].type] || 0) + 1;
        }
        if (state.viruses.length > maxViruses) maxViruses = state.viruses.length;
        if (state.cooperativeLinks.length > maxCoop) maxCoop = state.cooperativeLinks.length;
        if (state.symbioticPairs.length > maxSym) maxSym = state.symbioticPairs.length;
        if (state.dnaFragments.length > maxDna) maxDna = state.dnaFragments.length;
    }

    const finalOrder = engine.computeOrderMetrics();
    const summary = engine.getSummary();
    return { initial, finalOrder, summary, events, maxViruses, maxCoop, maxSym, maxDna };
}

test('Higher order genuinely emerges from primordial lower-order proto-cells across independent seeds', () => {
    for (const seed of [1337, 2026]) {
        const res = runEmergenceTrial(seed, 3500);

        // Primordial baseline starts low-order
        assert.equal(res.initial.meanNodes, CONFIG.MIN_NODES);
        assert.equal(res.initial.meanSensors, 0);
        assert.equal(res.initial.totalCrisprMemories, 0);

        // Stability & zero NaNs
        assert.equal(res.summary.nanAgents, 0, `Seed ${seed}: zero NaN agents`);
        assert.ok(res.summary.aliveCount >= 30, `Seed ${seed}: viable population (${res.summary.aliveCount})`);
        assert.ok(res.maxViruses <= CONFIG.MAX_VIRUSES, `Seed ${seed}: viruses bounded by MAX_VIRUSES (${res.maxViruses})`);

        // Measurable emergence of higher order over time
        assert.ok(
            res.finalOrder.orderIndex > res.initial.orderIndex + 3.0,
            `Seed ${seed}: Order Index must rise significantly (${res.initial.orderIndex.toFixed(2)} -> ${res.finalOrder.orderIndex.toFixed(2)})`
        );
        assert.ok(res.finalOrder.meanSensors > 0.1, `Seed ${seed}: sensors must emerge from 0 (got ${res.finalOrder.meanSensors.toFixed(2)})`);
        assert.ok(res.finalOrder.meanSpeed > 2.0, `Seed ${seed}: active motility must emerge (got ${res.finalOrder.meanSpeed.toFixed(2)})`);
        assert.ok(res.finalOrder.meanEfficiency > res.initial.meanEfficiency, `Seed ${seed}: metabolic efficiency must improve`);

        // All molecular & ecological systems actively firing (zero dead subsystems)
        assert.ok((res.events.conjugation || 0) > 0, `Seed ${seed}: HGT conjugation must occur`);
        assert.ok((res.events.transformation || 0) + (res.events.gene_integration || 0) > 0, `Seed ${seed}: free DNA transformation must occur`);
        assert.ok((res.events.infection_start || 0) > 0 && (res.events.viral_burst || 0) > 0, `Seed ${seed}: viral lytic cycles must occur`);
        assert.ok((res.events.crispr_memory_formed || 0) > 0 && (res.events.crispr_defense || 0) > 0, `Seed ${seed}: CRISPR adaptive immunity must emerge & defend`);
        assert.ok((res.events.cooperation_formed || 0) > 0 && res.maxCoop > 0, `Seed ${seed}: cooperative colonies must form`);
        assert.ok((res.events.symbiosis_formed || 0) > 0, `Seed ${seed}: cross-species symbiosis must form`);
        assert.ok(res.summary.metapopulationPatches >= 4, `Seed ${seed}: metapopulation patches must be initialized`);
        assert.ok(res.summary.popGenTrackedSpecies > 0, `Seed ${seed}: population genetics must track active species`);
    }
});
