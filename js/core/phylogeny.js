/**
 * Phylogeny & Clade Lineage Tracker
 *
 * Records real speciation events, clade lifespans, and abundance time-series
 * for Muller plots, phylogenetic trees, and quantitative evolutionary exports.
 */

import { getSpeciesColor } from './species.js';

const MAX_MULLER_SNAPSHOTS = 240;

const clades = new Map();        // species_marker -> clade metadata
const mullerSnapshots = [];      // [{ tick, total, counts: { [species]: n } }]
const speciationEvents = [];     // [{ tick, parentSpecies, childSpecies, originType }]

/**
 * Reset phylogeny tracker for fresh/deterministic simulation runs
 */
export function resetPhylogeny() {
    clades.clear();
    mullerSnapshots.length = 0;
    speciationEvents.length = 0;
}

/**
 * Ensure a species clade record exists
 */
export function ensureClade(speciesMarker, tick = 0, parentSpecies = null, originType = 'founder') {
    let clade = clades.get(speciesMarker);
    if (!clade) {
        clade = {
            id: speciesMarker,
            parentSpecies,
            originType,
            birthTick: tick,
            extinctTick: null,
            peakCount: 0,
            currentCount: 0,
            color: getSpeciesColor(speciesMarker)
        };
        clades.set(speciesMarker, clade);
    }
    return clade;
}

/**
 * Record a speciation / clade-splitting event
 */
export function recordSpeciation(parentSpecies, childSpecies, tick, originType = 'drift') {
    if (parentSpecies === childSpecies) return;
    ensureClade(parentSpecies, tick, null, 'founder');
    ensureClade(childSpecies, tick, parentSpecies, originType);
    speciationEvents.push({
        tick,
        parentSpecies,
        childSpecies,
        originType
    });
    if (speciationEvents.length > 500) {
        speciationEvents.shift();
    }
}

/**
 * Sample current alive population clade abundances for the Muller plot
 */
export function samplePhylogeny(agents, tick) {
    const counts = new Map();
    let total = 0;

    for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        if (!a.alive) continue;
        total++;
        const sp = a.genome.species_marker;
        counts.set(sp, (counts.get(sp) || 0) + 1);
    }

    // Update live clades and detect extinctions
    for (const [sp, clade] of clades.entries()) {
        const c = counts.get(sp) || 0;
        clade.currentCount = c;
        if (c > clade.peakCount) clade.peakCount = c;
        if (c === 0 && clade.extinctTick === null && tick > clade.birthTick) {
            clade.extinctTick = tick;
        } else if (c > 0 && clade.extinctTick !== null) {
            clade.extinctTick = null;
        }
    }

    for (const [sp, c] of counts.entries()) {
        const clade = ensureClade(sp, tick, null, tick === 0 ? 'founder' : 'emergent');
        clade.currentCount = c;
        if (c > clade.peakCount) clade.peakCount = c;
    }

    const countsObj = {};
    for (const [sp, c] of counts.entries()) {
        countsObj[sp] = c;
    }

    mullerSnapshots.push({ tick, total, counts: countsObj });
    if (mullerSnapshots.length > MAX_MULLER_SNAPSHOTS) {
        mullerSnapshots.shift();
    }
}

/**
 * Return current phylogeny data for rendering and export
 */
export function getPhylogenyData() {
    const cladeList = Array.from(clades.values()).sort((a, b) => a.birthTick - b.birthTick || b.peakCount - a.peakCount);
    const activeClades = cladeList.filter(c => c.currentCount > 0).length;
    return {
        clades: cladeList,
        totalClades: cladeList.length,
        activeClades,
        extinctClades: cladeList.length - activeClades,
        speciationCount: speciationEvents.length,
        speciationEvents: speciationEvents.slice(-100),
        snapshots: mullerSnapshots
    };
}

/**
 * Serialize phylogeny state for lossless snapshots
 */
export function serializePhylogeny() {
    return {
        clades: Array.from(clades.values()),
        speciationEvents: [...speciationEvents],
        snapshots: mullerSnapshots.map(s => ({
            tick: s.tick,
            total: s.total,
            counts: { ...s.counts }
        }))
    };
}

/**
 * Restore phylogeny state from a saved snapshot
 */
export function restorePhylogeny(saved) {
    resetPhylogeny();
    if (!saved) return;
    for (const c of (saved.clades || [])) {
        clades.set(c.id, { ...c });
    }
    for (const e of (saved.speciationEvents || [])) {
        speciationEvents.push({ ...e });
    }
    for (const s of (saved.snapshots || [])) {
        mullerSnapshots.push({
            tick: s.tick,
            total: s.total,
            counts: { ...(s.counts || {}) }
        });
    }
}
