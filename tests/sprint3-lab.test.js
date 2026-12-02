import test from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { SimulationEngine } from '../js/engine/simEngine.js';
import { getScenarioList, applyScenarioConfig } from '../js/scenarios/presets.js';
import { getPhylogenyData } from '../js/core/phylogeny.js';
import { exportTelemetryCSV, buildTelemetryJSON } from '../js/ui/phylogenyView.js';

test('All 5 curated scientific scenarios initialize cleanly, isolate config overrides, and run with zero NaNs', () => {
    const scenarios = getScenarioList();
    assert.equal(scenarios.length, 5);

    for (const preset of scenarios) {
        const engine = new SimulationEngine();
        engine.init({ scenario: preset.id, seed: preset.defaultSeed, agentCount: 45 });
        const summary = engine.runTicks(300);

        assert.equal(summary.scenario, preset.id);
        assert.equal(summary.nanAgents, 0, `${preset.id}: must have 0 NaNs`);
        assert.ok(summary.aliveCount > 0, `${preset.id}: population must survive`);
        assert.ok(summary.totalClades >= 3, `${preset.id}: phylogeny must track founding clades`);
    }

    // Verify switching back to primordial-soup restores clean base config (no leak from toxin-hgt)
    applyScenarioConfig('primordial-soup');
    assert.equal(CONFIG.CATASTROPHE_CHANCE, 0.0001);
});

test('Phylogeny tracker records Muller plot snapshots and telemetry exporters output valid CSV & JSON', () => {
    const engine = new SimulationEngine({ seed: 2026 });
    engine.init({ scenario: 'archipelago', seed: 2026, agentCount: 55 });
    engine.runTicks(600);

    const phylo = getPhylogenyData();
    assert.ok(phylo.snapshots.length >= 6, `Expected >= 6 Muller snapshots, got ${phylo.snapshots.length}`);
    assert.ok(phylo.totalClades >= 4, 'Archipelago starts with 4 founder clades');

    const csv = exportTelemetryCSV(engine.emergenceHistory);
    const lines = csv.trim().split('\n');
    assert.ok(lines[0].includes('orderIndex'), 'CSV header must include orderIndex');
    assert.ok(lines.length >= 7, `CSV must have header + >=6 rows (got ${lines.length})`);

    const report = buildTelemetryJSON(engine);
    assert.equal(report.scenario, 'archipelago');
    assert.ok(report.summary && report.phylogeny && report.populationGenetics);
    assert.ok(Array.isArray(report.emergenceHistory) && report.emergenceHistory.length >= 6);
});
