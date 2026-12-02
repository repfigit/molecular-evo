/**
 * Scientific Lab Visualizations & Telemetry Export
 *
 * Renders:
 *  - Live Emergent Order Curve (Order Index, Complexity, Coupling, Motility)
 *  - Live Phylogenetic Muller Plot (stacked clade abundance waves over time)
 *  - CSV & JSON telemetry exporters for reproducible analysis
 */

import { state } from '../state.js';
import { getSpeciesColor } from '../core/species.js';
import { getPhylogenyData } from '../core/phylogeny.js';
import { getPopulationGeneticsStats } from '../systems/population-genetics.js';
import { getMetapopulationStats } from '../systems/metapopulation.js';
import { getCoevolutionStats } from '../systems/coevolution.js';

/**
 * Render multi-series Emergent Order chart showing higher order emerging from lower order
 */
export function renderEmergentOrderChart(canvas, history) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const pad = { top: 22, right: 12, bottom: 22, left: 36 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    ctx.fillStyle = '#141426';
    ctx.fillRect(0, 0, w, h);

    if (!history || history.length < 2) {
        ctx.fillStyle = '#6b7280';
        ctx.font = '11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('Run simulation to observe emergence...', w / 2, h / 2);
        ctx.textAlign = 'left';
        return;
    }

    const maxOrder = Math.max(12, ...history.map(p => p.orderIndex || 0));
    const maxSpeed = Math.max(10, ...history.map(p => p.meanSpeed || 0));

    // Grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 3; g++) {
        const y = pad.top + (g / 3) * ph;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + pw, y);
        ctx.stroke();
    }

    const drawSeries = (getter, maxVal, color, lineWidth = 2) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        for (let i = 0; i < history.length; i++) {
            const x = pad.left + (i / (history.length - 1)) * pw;
            const norm = Math.max(0, Math.min(1, getter(history[i]) / maxVal));
            const y = pad.top + ph - norm * ph;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    };

    // Primary: Emergent Order Index (bright emerald), Speed (cyan), Coupling (amber)
    drawSeries(p => p.meanSpeed || 0, maxSpeed, '#38bdf8', 1.4);
    drawSeries(p => (p.sensorimotorCoupling || 0) * 100, 100, '#fbbf24', 1.4);
    drawSeries(p => p.orderIndex || 0, maxOrder, '#34d399', 2.2);

    // Axis labels
    ctx.fillStyle = '#9ca3af';
    ctx.font = '9px monospace';
    ctx.fillText(maxOrder.toFixed(0), 4, pad.top + 8);
    ctx.fillText('0', 4, pad.top + ph);
    const first = history[0];
    const last = history[history.length - 1];
    ctx.fillText(`t=${first.tick}`, pad.left, h - 6);
    ctx.fillText(`t=${last.tick}`, pad.left + pw - 36, h - 6);

    // Legend & delta badge
    const delta = (last.orderIndex - first.orderIndex);
    const deltaStr = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`;
    ctx.fillStyle = '#34d399';
    ctx.fillText(`Order:${last.orderIndex.toFixed(1)} (${deltaStr})`, pad.left, 13);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`Spd:${last.meanSpeed.toFixed(1)}`, pad.left + 122, 13);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(`Coup:${(last.sensorimotorCoupling * 100).toFixed(0)}%`, pad.left + 190, 13);
}

/**
 * Render stacked Muller Plot of clade abundance waves over time
 */
export function renderMullerPlot(canvas, phylogenyData) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const pad = { top: 20, right: 10, bottom: 20, left: 10 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    ctx.fillStyle = '#141426';
    ctx.fillRect(0, 0, w, h);

    const snaps = phylogenyData?.snapshots || [];
    if (snaps.length < 2) {
        ctx.fillStyle = '#6b7280';
        ctx.font = '11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('Collecting clade waves...', w / 2, h / 2);
        ctx.textAlign = 'left';
        return;
    }

    // Order clades chronologically by birthTick so nested waves read clearly
    const orderedSpecies = (phylogenyData.clades || []).map(c => String(c.id));
    if (orderedSpecies.length === 0) return;

    const colW = pw / (snaps.length - 1);

    // Precompute cumulative stacked fractions per snapshot
    const stacks = snaps.map(s => {
        const total = s.total || 1;
        let acc = 0;
        const bands = [];
        for (let k = 0; k < orderedSpecies.length; k++) {
            const sp = orderedSpecies[k];
            const c = s.counts[sp] || 0;
            const y0 = acc;
            acc += c / total;
            bands.push([y0, acc]);
        }
        return bands;
    });

    // Draw filled stacked ribbons for each clade with non-zero presence
    for (let k = 0; k < orderedSpecies.length; k++) {
        let hasAny = false;
        for (let i = 0; i < stacks.length; i++) {
            if (stacks[i][k][1] > stacks[i][k][0]) {
                hasAny = true;
                break;
            }
        }
        if (!hasAny) continue;

        ctx.fillStyle = getSpeciesColor(Number(orderedSpecies[k]));
        ctx.beginPath();
        // Top edge left-to-right
        for (let i = 0; i < stacks.length; i++) {
            const x = pad.left + i * colW;
            const y = pad.top + ph - stacks[i][k][1] * ph;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        // Bottom edge right-to-left
        for (let i = stacks.length - 1; i >= 0; i--) {
            const x = pad.left + i * colW;
            const y = pad.top + ph - stacks[i][k][0] * ph;
            ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
    }

    // Header summary
    ctx.fillStyle = '#e5e7eb';
    ctx.font = '9px monospace';
    ctx.fillText(
        `Clades: ${phylogenyData.activeClades} active / ${phylogenyData.totalClades} total | Speciations: ${phylogenyData.speciationCount}`,
        pad.left,
        13
    );
    ctx.fillStyle = '#9ca3af';
    ctx.fillText(`t=${snaps[0].tick}`, pad.left, h - 5);
    ctx.fillText(`t=${snaps[snaps.length - 1].tick}`, pad.left + pw - 38, h - 5);
}

/**
 * Format emergence time-series as RFC-4180 CSV for notebooks/R/Python analysis
 */
export function exportTelemetryCSV(emergenceHistory) {
    const columns = [
        'tick',
        'generation',
        'aliveCount',
        'orderIndex',
        'meanComplexity',
        'meanNodes',
        'meanMotors',
        'meanSensors',
        'sensorimotorCoupling',
        'meanSpeed',
        'meanEfficiency',
        'meanFinAsymmetry',
        'trophicEntropy',
        'crisprPrevalence',
        'totalCrisprMemories',
        'plasmidPrevalence',
        'totalPlasmids',
        'socialOrderFraction'
    ];
    const lines = [columns.join(',')];
    for (const row of (emergenceHistory || [])) {
        lines.push(columns.map(col => {
            const v = row[col];
            return typeof v === 'number' ? Number(v.toFixed(5)) : (v ?? '');
        }).join(','));
    }
    return lines.join('\n') + '\n';
}

/**
 * Build comprehensive JSON telemetry bundle (summary + emergence + phylogeny + pop-genetics)
 */
export function buildTelemetryJSON(engine) {
    const alive = state.agents.filter(a => a.alive);
    return {
        exportedAt: new Date().toISOString(),
        scenario: engine?.scenarioId || 'primordial-soup',
        summary: engine ? engine.getSummary() : null,
        emergenceHistory: engine ? engine.emergenceHistory : [],
        phylogeny: getPhylogenyData(),
        populationGenetics: getPopulationGeneticsStats(),
        metapopulation: getMetapopulationStats(alive),
        coevolution: getCoevolutionStats()
    };
}
