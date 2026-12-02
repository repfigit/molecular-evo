import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { CONFIG } from '../js/config.js';
import { state } from '../js/state.js';
import { SimulationEngine } from '../js/engine/simEngine.js';
import { deserializeState } from '../js/utils/history.js';
import { SpatialHash } from '../js/utils/spatial.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const cliPath = path.join(root, 'cli', 'run-experiment.js');

test('Headless CLI lists scenarios, runs seeded sweep, and exports valid CSV/JSON/loadable snapshot', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'molevo-cli-test-'));
    try {
        const listOut = execFileSync(process.execPath, [cliPath, '--list'], { encoding: 'utf8' });
        assert.ok(listOut.includes('primordial-soup'));
        assert.ok(listOut.includes('red-queen'));
        assert.ok(listOut.includes('archipelago'));

        const csvFile = path.join(tmpDir, 'telemetry.csv');
        const jsonFile = path.join(tmpDir, 'report.json');
        const snapFile = path.join(tmpDir, 'snapshot.json');

        const runOut = execFileSync(process.execPath, [
            cliPath,
            '--scenario', 'red-queen',
            '--seed', '4040',
            '--ticks', '400',
            '--csv', csvFile,
            '--json', jsonFile,
            '--snapshot', snapFile
        ], { encoding: 'utf8' });

        assert.ok(runOut.includes('red-queen'), 'CLI output must include scenario row');
        assert.ok(fs.existsSync(csvFile), 'CSV file must be written');
        assert.ok(fs.existsSync(jsonFile), 'JSON report must be written');
        assert.ok(fs.existsSync(snapFile), 'Snapshot file must be written');

        const csvLines = fs.readFileSync(csvFile, 'utf8').trim().split('\n');
        assert.ok(csvLines.length >= 5, 'CSV should have header + 4 snapshots');

        const report = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
        assert.equal(report.scenario, 'red-queen');
        assert.equal(report.summary.tick, 400);

        // Verify browser-loadable v2.0.0 snapshot produced by CLI reloads cleanly
        const snap = JSON.parse(fs.readFileSync(snapFile, 'utf8'));
        const sh = new SpatialHash(CONFIG.SPATIAL_CELL_SIZE);
        const ok = deserializeState(snap, sh);
        assert.equal(ok, true);
        assert.equal(state.tick, 400);
        assert.equal(state.scenarioId, 'red-queen');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('Optimized SimulationEngine sustains high throughput (> 250 UPS on 1000 ticks)', () => {
    const engine = new SimulationEngine({ seed: 1337 });
    engine.init({ scenario: 'primordial-soup', seed: 1337 });
    const t0 = performance.now();
    const summary = engine.runTicks(1000);
    const elapsedSec = (performance.now() - t0) / 1000;
    const ups = 1000 / elapsedSec;

    assert.equal(summary.nanAgents, 0);
    assert.ok(ups > 250, `Expected sustained > 250 UPS, got ${ups.toFixed(0)} UPS`);
});
