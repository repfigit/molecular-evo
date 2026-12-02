#!/usr/bin/env node
/**
 * Headless CLI Experiment Runner for Molecular Evolution Simulator
 *
 * Examples:
 *   npm run sim -- --list
 *   npm run sim -- --scenario primordial-soup --seed 1337 --ticks 3000
 *   npm run sim -- --scenario red-queen --seeds 101,202,303 --ticks 2000
 *   npm run sim -- --scenario archipelago --seed 7070 --ticks 2000 --csv out.csv --json report.json --snapshot save.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { SimulationEngine } from '../js/engine/simEngine.js';
import { getScenario, getScenarioList } from '../js/scenarios/presets.js';
import { exportTelemetryCSV, buildTelemetryJSON } from '../js/ui/phylogenyView.js';
import { serializeState } from '../js/utils/history.js';

function parseArgs(argv) {
    const args = {
        scenario: 'primordial-soup',
        seeds: null,
        seed: null,
        ticks: 2000,
        csv: null,
        json: null,
        snapshot: null,
        list: false,
        help: false
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--list') args.list = true;
        else if (arg === '--help' || arg === '-h') args.help = true;
        else if (arg === '--scenario' && argv[i + 1]) args.scenario = argv[++i];
        else if (arg === '--seed' && argv[i + 1]) args.seed = parseInt(argv[++i], 10);
        else if (arg === '--seeds' && argv[i + 1]) {
            args.seeds = argv[++i].split(',').map(s => parseInt(s.trim(), 10)).filter(Number.isFinite);
        }
        else if (arg === '--ticks' && argv[i + 1]) args.ticks = Math.max(1, parseInt(argv[++i], 10) || 2000);
        else if (arg === '--csv' && argv[i + 1]) args.csv = argv[++i];
        else if (arg === '--json' && argv[i + 1]) args.json = argv[++i];
        else if (arg === '--snapshot' && argv[i + 1]) args.snapshot = argv[++i];
    }
    return args;
}

function writeOut(filePath, content) {
    const abs = path.resolve(filePath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
    console.log(`  Wrote ${abs}`);
}

const args = parseArgs(process.argv.slice(2));

if (args.help) {
    console.log(`Molecular Evolution Simulator — Headless CLI Experiment Runner

Usage:
  node cli/run-experiment.js [options]

Options:
  --list                List all curated scientific scenarios
  --scenario <id|all>   Scenario ID (default: primordial-soup) or "all"
  --seed <int>          Single deterministic seed
  --seeds <a,b,c>       Comma-separated multi-seed batch sweep
  --ticks <int>         Number of simulation ticks (default: 2000)
  --csv <path>          Write emergence time-series CSV (last run)
  --json <path>         Write full JSON lab telemetry report (last run)
  --snapshot <path>     Write browser-loadable v2.0.0 save snapshot (last run)
`);
    process.exit(0);
}

if (args.list) {
    console.log('Available Scientific Scenarios:\n');
    for (const s of getScenarioList()) {
        console.log(`  ${s.id.padEnd(16)} (default seed: ${s.defaultSeed}) — ${s.name}`);
        console.log(`  ${' '.repeat(16)} ${s.description}\n`);
    }
    process.exit(0);
}

const scenarioIds = args.scenario === 'all'
    ? getScenarioList().map(s => s.id)
    : [getScenario(args.scenario).id];

console.log('Scenario         | Seed  | Ticks | Alive | Sp | Order (0 -> T) | Nodes/Mot/Sen   | Coup  | Spd  | CRISPR | Plas | UPS  | Hash');
console.log('-'.repeat(126));

let lastEngine = null;
for (const scenarioId of scenarioIds) {
    const preset = getScenario(scenarioId);
    const seedList = args.seeds && args.seeds.length > 0
        ? args.seeds
        : [args.seed ?? preset.defaultSeed];

    for (const seed of seedList) {
        const engine = new SimulationEngine({ seed, scenario: scenarioId });
        engine.init({ scenario: scenarioId, seed });
        const initOrder = engine.computeOrderMetrics().orderIndex;

        const t0 = performance.now();
        const summary = engine.runTicks(args.ticks);
        const elapsedSec = Math.max(0.001, (performance.now() - t0) / 1000);
        const ups = Math.round(args.ticks / elapsedSec);
        const hash = engine.getStateHash();

        console.log(
            `${scenarioId.padEnd(16)} | ` +
            `${String(seed).padStart(5)} | ` +
            `${String(args.ticks).padStart(5)} | ` +
            `${String(summary.aliveCount).padStart(5)} | ` +
            `${String(summary.speciesCount).padStart(2)} | ` +
            `${initOrder.toFixed(2).padStart(5)} -> ${summary.orderIndex.toFixed(2).padStart(5)} | ` +
            `${summary.avgNodes.toFixed(1)}/${summary.avgMotors.toFixed(2)}/${summary.avgSensors.toFixed(2)}`.padEnd(15) + ` | ` +
            `${(summary.sensorimotorCoupling * 100).toFixed(1).padStart(4)}% | ` +
            `${summary.avgSpeed.toFixed(1).padStart(4)} | ` +
            `${String(summary.crisprMemories).padStart(6)} | ` +
            `${String(summary.totalPlasmids).padStart(4)} | ` +
            `${String(ups).padStart(4)} | ` +
            `${hash}`
        );

        lastEngine = engine;
    }
}

if (lastEngine) {
    if (args.csv) {
        writeOut(args.csv, exportTelemetryCSV(lastEngine.emergenceHistory));
    }
    if (args.json) {
        writeOut(args.json, JSON.stringify(buildTelemetryJSON(lastEngine), null, 2));
    }
    if (args.snapshot) {
        writeOut(args.snapshot, JSON.stringify(serializeState()));
    }
}
