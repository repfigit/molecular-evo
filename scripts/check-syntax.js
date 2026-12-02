/**
 * Zero-dependency static syntax, hygiene, and invariant checker.
 * Verifies:
 *  1. Every .js file parses cleanly (`node --check`)
 *  2. Zero raw Math.random() calls inside simulation code (js/)
 *  3. Zero duplicate top-level keys inside CONFIG (js/config.js)
 *  4. Headless engine (js/engine/) has zero DOM references (document/window)
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const errors = [];

function walk(dir, out = []) {
    for (const entry of readdirSync(dir)) {
        if (entry.startsWith('.') || entry === 'node_modules') continue;
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) walk(full, out);
        else if (entry.endsWith('.js')) out.push(full);
    }
    return out;
}

const files = [
    ...walk(join(root, 'js')),
    ...walk(join(root, 'cli')),
    ...walk(join(root, 'scripts')),
    ...walk(join(root, 'tests'))
];

for (const file of files) {
    const rel = relative(root, file);
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
        errors.push(`Syntax error in ${rel}: ${err.stderr?.toString().trim() || err.message}`);
    }

    if (rel.startsWith('js/') && rel !== 'js/utils/rng.js') {
        const src = readFileSync(file, 'utf8');
        // Strip single-line and block comments before checking Math.random()
        const stripped = src
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        if (/\bMath\.random\s*\(/.test(stripped)) {
            errors.push(`Raw Math.random() found in ${rel} (use random() from utils/rng.js)`);
        }
    }

    if (rel.startsWith('js/engine/')) {
        const src = readFileSync(file, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        if (/\b(document|window)\s*\./.test(src)) {
            errors.push(`DOM global referenced in headless engine file ${rel}`);
        }
    }
}

// Check js/config.js for duplicate keys inside export const CONFIG = { ... };
const configSrc = readFileSync(join(root, 'js', 'config.js'), 'utf8');
const configMatch = configSrc.match(/export const CONFIG\s*=\s*\{([\s\S]*?)\n\};/);
if (configMatch) {
    const seen = new Map();
    const lines = configMatch[1].split('\n');
    let depth = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].replace(/\/\/.*$/, '');
        if (depth === 0) {
            const keyMatch = line.match(/^\s{4}([A-Z0-9_]+)\s*:/);
            if (keyMatch) {
                const key = keyMatch[1];
                if (seen.has(key)) {
                    errors.push(`Duplicate CONFIG key "${key}" in js/config.js (first at block line ${seen.get(key)}, again at ${i + 1})`);
                } else {
                    seen.set(key, i + 1);
                }
            }
        }
        for (const ch of line) {
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
        }
    }
}

if (errors.length > 0) {
    console.error(`Lint failed with ${errors.length} issue(s):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
}

console.log(`Lint passed: ${files.length} JS files checked, 0 syntax errors, 0 raw Math.random(), 0 duplicate CONFIG keys.`);
