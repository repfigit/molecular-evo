/**
 * Headless Chrome CDP smoke test (zero external dependencies).
 * Serves the static app on an ephemeral localhost port and verifies:
 *  - 0 console errors & 0 page exceptions
 *  - Canvas ctx.save()/ctx.restore() depth returns to 0 on every frame (no leak)
 *  - Live Status UI updates (including Resources gauge & agent/food counts)
 *  - Reset keeps the rAF loop alive so Play works immediately afterward
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8'
};

const chromeBin = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
    .find(p => fs.existsSync(p));
if (!chromeBin) {
    console.error('No Chrome/Chromium binary found for browser smoke test.');
    process.exit(1);
}

const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    const filePath = path.join(root, reqPath === '/' ? 'index.html' : reqPath);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
    } else {
        res.writeHead(404);
        res.end('Not found');
    }
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'molevo-chrome-'));

const chrome = spawn(chromeBin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });

let wsUrl = null;
await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome startup timeout')), 10000);
    chrome.stderr.on('data', d => {
        const m = d.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
            wsUrl = m[1];
            clearTimeout(timer);
            resolve();
        }
    });
});

const targets = await (await fetch(wsUrl.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*/, '/json/list'))).json();
const pageWs = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise(r => pageWs.addEventListener('open', r));

let id = 1;
const pending = new Map();
const consoleErrors = [];
const exceptions = [];

pageWs.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
    } else if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || ''));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(msg.params.args.map(a => a.value || a.description).join(' '));
    }
});

const send = (method, params = {}) => new Promise(res => {
    const cid = id++;
    pending.set(cid, res);
    pageWs.send(JSON.stringify({ id: cid, method, params }));
});

const evalJS = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result?.result?.value;
};

let exitCode = 0;
try {
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
            window.__ctxDepth = 0;
            window.__ctxSaves = 0;
            window.__ctxRestores = 0;
            const origSave = CanvasRenderingContext2D.prototype.save;
            const origRestore = CanvasRenderingContext2D.prototype.restore;
            CanvasRenderingContext2D.prototype.save = function() {
                if (this.canvas && this.canvas.id === 'simulation-canvas') {
                    window.__ctxDepth++;
                    window.__ctxSaves++;
                }
                return origSave.apply(this, arguments);
            };
            CanvasRenderingContext2D.prototype.restore = function() {
                if (this.canvas && this.canvas.id === 'simulation-canvas') {
                    window.__ctxDepth--;
                    window.__ctxRestores++;
                }
                return origRestore.apply(this, arguments);
            };
        `
    });

    await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await new Promise(r => setTimeout(r, 1200));

    const phase1 = await evalJS(`({
        initialized: !!window.simulation && !!window.state,
        running: window.state?.running,
        paused: window.state?.paused,
        agentsText: document.getElementById('value-total-agents')?.textContent,
        resourcesText: document.getElementById('value-resources')?.textContent,
        predationToggle: !!document.getElementById('toggle-predation'),
        ctxDepth: window.__ctxDepth,
        ctxSaves: window.__ctxSaves,
        ctxRestores: window.__ctxRestores
    })`);

    await evalJS(`
        document.getElementById('speed-slider').value = '8';
        document.getElementById('speed-slider').dispatchEvent(new Event('input'));
        document.getElementById('btn-play-pause').click();
    `);
    await new Promise(r => setTimeout(r, 1500));

    const phase2 = await evalJS(`({
        tick: window.state.tick,
        agentsText: document.getElementById('value-total-agents')?.textContent,
        foodText: document.getElementById('value-food-count')?.textContent,
        resourcesText: document.getElementById('value-resources')?.textContent,
        ctxDepth: window.__ctxDepth,
        ctxSaves: window.__ctxSaves,
        ctxRestores: window.__ctxRestores
    })`);

    await evalJS(`document.getElementById('btn-reset').click();`);
    await new Promise(r => setTimeout(r, 200));
    const afterReset = await evalJS(`({ tick: window.state.tick, running: window.state.running, paused: window.state.paused })`);

    await evalJS(`document.getElementById('btn-play-pause').click();`);
    await new Promise(r => setTimeout(r, 600));
    const afterReplay = await evalJS(`({ tick: window.state.tick, running: window.state.running, ctxDepth: window.__ctxDepth })`);

    // Sprint 3 Lab checks: select agent -> Clone in Genome Lab -> launch Red Queen scenario -> toggle overlays
    const labChecks = await evalJS(`(() => {
        const beforeCount = window.state.agents.length;
        window.state.selectedEntity = window.state.agents[0];
        window.state.selectedType = 'agent';
        window.simulation.updateSelectedPanel();
        document.getElementById('btn-lab-clone')?.click();
        const afterCloneCount = window.state.agents.length;

        const sel = document.getElementById('scenario-select');
        sel.value = 'red-queen';
        sel.dispatchEvent(new Event('change'));
        document.getElementById('btn-launch-scenario')?.click();

        document.getElementById('btn-viz-metapop')?.click();
        document.getElementById('btn-viz-hud')?.click();
        window.simulation.render();

        return {
            clonedDelta: afterCloneCount - beforeCount,
            scenarioId: window.simulation.engine.scenarioId,
            hasOrderCanvas: !!document.getElementById('graph-emergent-order'),
            hasMullerCanvas: !!document.getElementById('graph-muller-plot'),
            orderIndexText: document.getElementById('value-order-index')?.textContent,
            ctxDepth: window.__ctxDepth
        };
    })()`);

    console.log('Load:', JSON.stringify(phase1));
    console.log('Running 1.5s @ 8x:', JSON.stringify(phase2));
    console.log('After Reset:', JSON.stringify(afterReset));
    console.log('Play After Reset:', JSON.stringify(afterReplay));
    console.log('Sprint 3 Lab:', JSON.stringify(labChecks));
    console.log(`Console errors: ${consoleErrors.length}, Exceptions: ${exceptions.length}`);

    const checks = [
        [phase1.initialized, 'Simulation failed to initialize'],
        [phase1.predationToggle, 'Missing toggle-predation checkbox'],
        [Number(phase1.resourcesText) > 0, 'Resources value not populated'],
        [phase1.ctxDepth === 0 && phase2.ctxDepth === 0 && afterReplay.ctxDepth === 0 && labChecks.ctxDepth === 0, 'Canvas ctx.save()/restore() stack leak detected'],
        [phase2.ctxSaves > 0 && phase2.ctxSaves === phase2.ctxRestores, 'Unbalanced canvas saves/restores'],
        [phase2.tick > 0, 'Simulation did not advance ticks while playing'],
        [afterReset.tick === 0 && afterReset.running === true, 'Reset broke simulation running loop'],
        [afterReplay.tick > 0, 'Play after Reset failed to advance ticks'],
        [labChecks.clonedDelta === 1, 'Genome Lab clone button did not spawn 1 agent'],
        [labChecks.scenarioId === 'red-queen', 'Scenario launcher did not switch to red-queen'],
        [labChecks.hasOrderCanvas && labChecks.hasMullerCanvas, 'Missing Emergent Order or Muller Plot canvas'],
        [Number(labChecks.orderIndexText) > 0, 'Order Index display not populated'],
        [consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`],
        [exceptions.length === 0, `Page exceptions: ${exceptions.join('; ')}`]
    ];

    for (const [ok, msg] of checks) {
        if (!ok) {
            console.error('FAIL:', msg);
            exitCode = 1;
        }
    }
    if (exitCode === 0) {
        console.log('Browser smoke test PASSED (all assertions green).');
    }
} finally {
    pageWs.close();
    chrome.kill('SIGTERM');
    await new Promise(r => {
        chrome.once('exit', r);
        setTimeout(r, 1500);
    });
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
}

process.exit(exitCode);
