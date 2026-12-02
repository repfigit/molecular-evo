/**
 * Deterministic Seeded PRNG (Mulberry32)
 *
 * Provides fast, reproducible pseudo-random number generation across both
 * browser and headless Node environments, with serializable internal state
 * for bit-exact save/load continuation.
 */

const DEFAULT_SEED = 1337;

/**
 * Hash an arbitrary string or number into a 32-bit unsigned integer seed.
 */
export function hashSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) {
        return (seed >>> 0) || 1;
    }
    if (typeof seed === 'string' && seed.length > 0) {
        // FNV-1a 32-bit hash
        let h = 2166136261 >>> 0;
        for (let i = 0; i < seed.length; i++) {
            h ^= seed.charCodeAt(i);
            h = Math.imul(h, 16777619) >>> 0;
        }
        return h || 1;
    }
    return DEFAULT_SEED;
}

/**
 * Create an isolated Mulberry32 PRNG instance.
 */
export function createRNG(seed = DEFAULT_SEED) {
    const initialSeed = hashSeed(seed);
    let state = initialSeed >>> 0;
    let calls = 0;

    function next() {
        calls++;
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    return {
        random: next,
        getSeed: () => initialSeed,
        getState: () => ({ seed: initialSeed, state, calls }),
        setState(saved) {
            if (!saved || typeof saved.state !== 'number') return;
            state = saved.state >>> 0;
            calls = typeof saved.calls === 'number' ? saved.calls : 0;
        }
    };
}

// Global default simulation RNG
let currentSeed = DEFAULT_SEED;
let rngState = DEFAULT_SEED >>> 0;
let rngCalls = 0;

/**
 * Initialize / re-seed the global simulation PRNG.
 */
export function setSeed(seed = DEFAULT_SEED) {
    currentSeed = hashSeed(seed);
    rngState = currentSeed >>> 0;
    rngCalls = 0;
    return currentSeed;
}

/**
 * Get the current seed value.
 */
export function getSeed() {
    return currentSeed;
}

/**
 * Serialize current PRNG internal state for lossless save/load.
 */
export function getRNGState() {
    return {
        seed: currentSeed,
        state: rngState,
        calls: rngCalls
    };
}

/**
 * Restore PRNG internal state from a saved snapshot.
 */
export function setRNGState(saved) {
    if (!saved || typeof saved.state !== 'number') {
        return false;
    }
    currentSeed = typeof saved.seed === 'number' ? (saved.seed >>> 0) : currentSeed;
    rngState = saved.state >>> 0;
    rngCalls = typeof saved.calls === 'number' ? saved.calls : 0;
    return true;
}

/**
 * Generate a deterministic pseudo-random float in [0, 1).
 * Drop-in replacement for Math.random().
 */
export function random() {
    rngCalls++;
    rngState = (rngState + 0x6D2B79F5) >>> 0;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
