// Renders a list of views on the weather look page and saves pictures, clips
// and GPU timings. Owns its server and headless browser and closes both.
//
//   node qa/weather-look-run.mjs views.json out-folder [--root folder] [--overlay folder]
//
// --profile: a browser profile of its own, for runs side by side
// --overlay: files found there are served instead of the checkout's, so a run
// can use a frozen copy of the code while the checkout is being edited.
// --page: another page with the same interface (look.apply, look.step ...), such as
// qa/snow-look.html. A view's "query" is added to its address, and its "mount",
// {"/trees": "a folder"}, lets the page read files that lie outside the checkout.
//
// views.json: [{name, sky, quality, weather, clouds, tod, yaw, pitch, fov, t,
//   clip: {seconds, fps, speed}, gpu: frames, eval: 'js run after apply'}]
// Whatever eval returns is saved beside the picture as text. "patience": seconds the page may take to start.
// A view with "page": "demo" is taken in the full demo instead. There yaw is
// the player's own, in degrees, and "wait" the seconds to let it run first, or
// "frames" the whole frames: the right measure where one frame takes seconds.
// "script": a module on this machine that takes over once the view stands, for films and measurements:
// export default async ({ evaluate, shot, send, view, out }) => { ... }          (send: a command of the browser's own protocol)
//
// BROWSER_PATH and BROWSER_FLAGS: another browser, or switches that a machine needs (a rented one without a screen).
// --pipelines: also writes pipelines.txt, every drawing program the page asked the card for: when, at once
// ("now": the page waits for it) or ahead of time ("ahead", and how long that took), how long its text is, its name,
// and marks of its vertex and fragment text, its state and its layout; pipelines-differ.txt says where two of one name differ.
// --soft: on the processor, without a graphics card. The look page starts there in
// half a minute, the full demo in some seven minutes; both draw every material.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const root = resolve(option('--root', fileURLToPath(new URL('../', import.meta.url))));
const overlay = option('--overlay', '');
const ownProfile = option('--profile', '');
const lookPage = option('--page', '') || 'qa/weather-look.html';
const size = option('--size', '1920x1080').split('x').map(Number);
const serveOnly = args.includes('--serve');
const tracing = args.includes('--pipelines') && args.splice(args.indexOf('--pipelines'), 1);
const soft = args.includes('--soft') && args.splice(args.indexOf('--soft'), 1);     // on the processor, without a graphics card
const [viewsFile, out] = args;
if (!serveOnly && (!viewsFile || !out)) throw new Error('Use: weather-look-run.mjs views.json out-folder, or --serve');
const views = serveOnly ? [] : JSON.parse(await readFile(viewsFile, 'utf8'));
if (!serveOnly) await mkdir(out, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.ktx2': 'image/ktx2' };
const mounts = Object.assign({}, ...views.map((view) => view.mount ?? {}));
const server = createServer(async (request, response) => {
    const whole = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    const mount = Object.keys(mounts).find((name) => whole.startsWith(name + '/'));
    const base = mount ? resolve(mounts[mount]) : root, asked = mount ? whole.slice(mount.length) : whole;
    const path = resolve(base, '.' + (asked.endsWith('/') ? asked + 'index.html' : asked));
    if (path !== base && !path.startsWith(base + sep)) { response.writeHead(403).end(); return; }
    try {
        const own = overlay && !mount && resolve(overlay, '.' + path.slice(base.length));
        const body = own ? await readFile(own).catch(() => readFile(path)) : await readFile(path);
        response.writeHead(200, { 'Content-Type': types[extname(path).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        response.end(body);
    } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
// --serve: only the server, for looking at the pages in a browser of your own
if (serveOnly) { console.log(origin); await new Promise(() => {}); }

// One profile is kept between runs: it holds only the browser's shader cache.
const profile = resolve(root, ownProfile || (soft ? '.artifacts/look-soft-browser' : '.artifacts/look-browser'));
await mkdir(profile, { recursive: true });
await rm(resolve(profile, 'DevToolsActivePort'), { force: true });
const chrome = process.env.BROWSER_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
// (A browser hands out a device's limits in steps. On the processor that would leave 16 textures
// a shader, where the richest materials of the demo read 24; without the steps there are 48.)
const onProcessor = ['--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dawn-features=tiered_adapter_limits'];
const launch = () => spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    // (a page nobody sees gets the lowest priority from Chrome and starves on a busy machine)
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
    '--enable-unsafe-webgpu', ...(soft ? onProcessor : []), ...(process.env.BROWSER_FLAGS?.split(' ').filter(Boolean) ?? []), '--mute-audio', `--window-size=${size[0]},${size[1]}`, 'about:blank'],
{ stdio: 'ignore', windowsHide: true });
let browser = launch();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let socket;
const pending = new Map();
let nextId = 0;
const send = (method, params = {}, timeoutMs = soft ? 1800000 : 240000) => new Promise((done, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
    pending.set(id, { done, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
};
const shot = async (format = 'png') => Buffer.from((await send('Page.captureScreenshot',
    { format, ...(format === 'jpeg' ? { quality: 95 } : {}), captureBeyondViewport: false })).data, 'base64');

const report = [];
let failed = false;
try {
    let port = null;
    for (let i = 1; i < 480 && !port; i++) {
        await sleep(125);
        // While an earlier browser with this profile is still closing, a new one gives up at once.
        if (i % 80 === 0 && browser.exitCode !== null) browser = launch();
        port = (await readFile(resolve(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0] || null;
    }
    if (!port) throw new Error('The browser did not start');
    const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((done, reject) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', ({ data }) => {
        const m = JSON.parse(data), call = pending.get(m.id);
        if (m.method === 'Runtime.exceptionThrown') console.log('page exception: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 1200));
        if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
            console.log(`page ${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 1200));
        }
        if (!call) return;
        clearTimeout(call.timer);
        pending.delete(m.id);
        if (m.error) call.reject(new Error(JSON.stringify(m.error))); else call.done(m.result);
    });
    await send('Runtime.enable');
    if (tracing) {
        await send('Page.enable');
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
            const device = globalThis.GPUDevice?.prototype, log = globalThis.__pipelines = [], began = performance.now(), code = new WeakMap(), plan = new WeakMap(), now = () => Math.round(performance.now() - began);
            if (!device) return;
            const mark = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
            // (what a program is made of, kept so that two of one name can be compared)
            const parts = globalThis.__parts = new Map(), keep = (label, part, text) => { const k = mark(text), at = `${label}|${part}`; if (!parts.has(at)) parts.set(at, new Map()); if (parts.get(at).size < 6) parts.get(at).set(k, text); return k; };
            for (const [name, of] of [['createShaderModule', (d) => d.code], ['createBindGroupLayout', (d) => JSON.stringify(d.entries)], ['createPipelineLayout', (d) => JSON.stringify([...d.bindGroupLayouts].map((l) => plan.get(l) ?? ''))]]) {
                const f = device[name]; device[name] = function (d) { const made = f.call(this, d); (name === 'createShaderModule' ? code : plan).set(made, of(d)); return made; };
            }
            const row = (kind, d, more) => {
                const v = code.get(d.vertex?.module ?? d.compute?.module) ?? '', f = code.get(d.fragment?.module) ?? '', label = d.label ?? '';
                const state = JSON.stringify([d.primitive, d.depthStencil, d.multisample, d.fragment?.targets, d.vertex?.buffers].map((x) => x ?? 0), (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(Object.assign({}, x)).sort()) : x));
                return [now(), kind, v.length + f.length, label, more ?? '', keep(label, 'vertex', v), keep(label, 'fragment', f), keep(label, 'state', state), keep(label, 'layout', plan.get(d.layout) ?? String(d.layout))];
            };
            for (const k of ['createRenderPipeline', 'createComputePipeline']) {
                const f = device[k], later = device[k + 'Async'];
                device[k] = function (d) { log.push(row('now', d, k === 'createComputePipeline' ? 'compute' : '')); return f.call(this, d); };
                device[k + 'Async'] = function (d) { const t = now(), r = row('ahead', d), p = later.call(this, d); log.push(r); p.then(() => { r[4] = `ready after ${now() - t} ms`; }, () => { r[4] = 'failed'; }); return p; };
            }
            let last = ''; setInterval(() => { const e = document.getElementById('boot'), text = !e || e.style.display === 'none' ? 'running' : e.textContent; if (text !== last) log.push([now(), 'STAGE', 0, last = text, '']); }, 50);
        }})()` });
    }
    await send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
    let loaded = null;
    const openDemo = async (view) => {
        await send('Page.navigate', { url: `${origin}/?automated=1&tod=${view.tod ?? 11}&skybox=${view.sky ?? 'earth'}&quality=${view.quality ?? 'balanced'}${view.query ?? ''}` });
        const set = (id, value) => evaluate(`(() => { const e = document.getElementById('${id}'); if (e.value === '${value}') return; e.value = '${value}'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        const ready = async (seconds) => {
            let last = '';
            for (let i = 0; i < seconds * 2; i++) {
                await sleep(500);
                const state = await evaluate(`({ open: document.getElementById('boot')?.style.display === 'none', text: document.getElementById('boot')?.textContent ?? '' })`).catch(() => null);
                if (state?.open) return;
                if (state?.text && state.text !== last) { last = state.text; console.log(`  ${(i / 2).toFixed(0).padStart(4)} s  ${last}`); }
                if (/failed/i.test(state?.text ?? '')) throw new Error('The demo did not start: ' + state.text);
            }
            throw new Error(`The demo did not start within ${seconds} s; it was at "${last}"`);
        };
        const patience = view.patience ?? (soft ? 2400 : 300);
        await ready(patience);
        for (const [id, value] of [['quality', view.quality ?? 'balanced'], ['skybox', view.sky ?? 'earth']]) {
            await set(id, value);
            await sleep(700);
            await ready(patience);
        }
    };
    const traced = async () => { if (tracing) await writeFile(resolve(out, 'pipelines.txt'), (await evaluate('__pipelines')).map((r) => r.join('\t')).join('\n') + '\n');
        // where two programs of one name differ, the first place they do
        if (tracing) await writeFile(resolve(out, 'pipelines-differ.txt'), (await evaluate(`[...__parts].filter(([, m]) => m.size > 1).map(([at, m]) => {
            const [[ka, a], [kb, b]] = [...m]; let i = 0; while (i < a.length && a[i] === b[i]) i++; const from = Math.max(0, i - 160);
            return at + '  ' + m.size + ' kinds, first difference at ' + i + ' of ' + a.length + ' / ' + b.length + '\\n    ' + ka + ': ' + a.slice(from, i + 160).replaceAll('\\n', ' ') + '\\n    ' + kb + ': ' + b.slice(from, i + 160).replaceAll('\\n', ' '); }).join('\\n\\n')`)) + '\n'); };
    // So many whole frames from now, then a halt, so that the picture is not taken from the middle of one.
    const drawFrames = async (count) => {
        const goal = await evaluate('_eanpaTest.paused = false, _eanpaTest.completedFrames') + count;
        while (await evaluate('_eanpaTest.completedFrames') < goal - 1) await sleep(200);
        await evaluate('_eanpaTest.pauseAfterFrame = true');
        while (!await evaluate('_eanpaTest.paused')) await sleep(200);
    };
    const applyDemo = async (view) => {
        await evaluate(`(() => {
            // (the view before may have left the page halted, at a flash of lightning for example)
            Object.assign(globalThis._eanpaTest, { paused: false, pauseAfterFrame: false });
            const tod = document.getElementById('tod'); tod.value = '${view.tod ?? 11}'; tod.dispatchEvent(new Event('input', { bubbles: true }));
            const system = globalThis._weather.system, name = '${view.weather ?? 'none'}', at = ${JSON.stringify(view.at ?? null)};
            for (const [id, value] of [['cloud-type', '${view.clouds ?? 'cumulus'}'], ['weather', name]]) {
                const e = document.getElementById(id);
                if (e.value !== value) { e.value = value; e.dispatchEvent(new Event('change', { bubbles: true })); }
            }
            system.tornado?.clear();
            system.setWeather(name, 1);
            system.uniforms.wetness.value = system.uniforms.wetTarget.value;
            system.uniforms.surfaceWater.value = Math.pow(system.uniforms.wetTarget.value, 1.8);
            if (system.uniforms.snowCover) system.uniforms.snowCover.value = Math.min(1, (system.state.def.snow ?? 0) * system.state.def.rain * system.state.k * 1.3);
            // (every view starts where the visitor arrives, wherever the one before it stood)
            const home = globalThis._home ??= globalThis._c.position.toArray();
            globalThis._c.position.set(...(at ?? home));
            Object.assign(globalThis._look, { yaw: ${(view.yaw ?? 0) * Math.PI / 180}, pitch: ${(view.pitch ?? 6) * Math.PI / 180}, vyaw: 0, vpitch: 0 });
        })()`);
        if (view.eval) await evaluate(view.eval);
        if (view.frames) await drawFrames(view.frames); else await sleep((view.wait ?? 4) * 1000);
        return { preset: await evaluate('_sky.state.preset') };
    };
    // (a view that fails is told and left behind: the others are drawn all the same, unless the page itself does not start)
    const draw = async (view) => {
        if (view.page === 'demo') {
            const key = `demo|${view.sky ?? 'earth'}|${view.quality ?? 'balanced'}|${view.query ?? ''}`, begun = Date.now();
            if (loaded !== key) { await openDemo(view); loaded = key; console.log(`demo ready: ${key} in ${((Date.now() - begun) / 1000).toFixed(1)} s`); await traced(); }
            const info = await applyDemo(view);
            // (messages are reported below; in the picture they would hide a third of the scene)
            await evaluate("for (const id of ['panel', 'controls']) document.getElementById(id).style.display = 'none'; for (const e of document.body.children) if (e.style?.zIndex === '99') e.style.visibility = 'hidden'");
            await writeFile(resolve(out, `${view.name}.png`), await shot());
            // (the page stands still after the last frame of a view: a script finds it running)
            if (view.script) await evaluate('Object.assign(_eanpaTest, { paused: false, pauseAfterFrame: false }), 0');
            if (view.script) await (await import(pathToFileURL(resolve(view.script)))).default({ evaluate, shot, send, view, out: resolve(out) });
            const entry = { name: view.name, ...info, fps: await evaluate("document.getElementById('fps').textContent + ' ' + document.getElementById('ms').textContent"),
                errors: await evaluate("[...document.body.children].filter((e) => e.style?.zIndex === '99' && e.style.display !== 'none').map((e) => e.textContent.trim().slice(0, 1500)).filter(Boolean)") };
            if (entry.errors.length) { failed = true; console.log(`${view.name}: ERRORS ${entry.errors.join(' | ')}`); }
            report.push(entry);
            console.log(`${view.name}: ${entry.fps}`);
            return;
        }
        const pageKey = `${view.sky ?? 'earth'}|${view.quality ?? 'balanced'}|${view.query ?? ''}`;
        const started = Date.now();
        if (loaded !== pageKey) {
            await send('Page.navigate', { url: `${origin}/${lookPage}?automated=1&sky=${view.sky ?? 'earth'}&quality=${view.quality ?? 'balanced'}${view.query ?? ''}` });
            for (let i = 0; ; i++) {
                await sleep(400);
                const state = await evaluate('({ready: !!globalThis.look?.ready, text: document.getElementById("status")?.textContent ?? ""})').catch(() => null);
                if (state?.ready) break;
                if (i > (view.patience ? view.patience * 2.5 : soft ? 420 : 170) || /error|invalid|failed/i.test(state?.text ?? '')) throw new Error('The look page did not start: ' + (state?.text ?? 'no answer').slice(0, 3000));
            }
            loaded = pageKey;
            console.log(`page ready: ${pageKey} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
        }
        const drawn = Date.now();
        const info = await evaluate(`look.apply(${JSON.stringify(view)})`);
        const answer = view.eval ? await evaluate(view.eval) : undefined;
        const entry = { name: view.name, ...info };
        if (answer !== undefined && answer !== null) await writeFile(resolve(out, `${view.name}.txt`), typeof answer === 'string' ? answer : JSON.stringify(answer, null, 1));
        if (view.clip) {
            const { seconds = 6, fps = 30, speed = 1 } = view.clip, frames = Math.round(seconds * fps);
            const encoder = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-',
                '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '15', '-preset', 'medium', '-movflags', '+faststart',
                resolve(out, `${view.name}.mp4`)], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
            const closed = new Promise((done, reject) => encoder.once('close', (code) => code ? reject(new Error('ffmpeg ' + code)) : done()));
            for (let i = 0; i < frames; i++) {
                if (view.clip.each) await evaluate(`(${view.clip.each})(${i}, ${i / frames})`);
                await evaluate(`look.step(${speed / fps})`);
                const picture = await shot('jpeg');
                if (!encoder.stdin.write(picture)) await new Promise((done) => encoder.stdin.once('drain', done));
            }
            encoder.stdin.end();
            await closed;
        } else await writeFile(resolve(out, `${view.name}.png`), await shot());
        if (view.gpu) entry.gpu = await evaluate(`look.profile(${view.gpu})`);
        entry.errors = await evaluate('look.errors.slice(0, 6)');
        if (entry.errors.length) { failed = true; console.log(`${view.name}: ERRORS ${entry.errors.join(' | ').slice(0, 1500)}`); }
        entry.seconds = (Date.now() - drawn) / 1000;
        report.push(entry);
        console.log(`${view.name}: ${entry.seconds.toFixed(1)} s${entry.gpu ? `, GPU ${entry.gpu.medianMs} ms a frame` : ''}`);
    };
    for (const view of views) {
        try { await draw(view); } catch (error) {
            if (/did not start/.test(String(error?.message))) throw error;
            failed = true; report.push({ name: view.name, error: String(error?.message ?? error) }); console.log(`${view.name}: FAILED ${String(error?.stack ?? error).slice(0, 700)}`);
        }
    }
} catch (error) { failed = true; console.error(String(error?.stack ?? error)); }
finally {
    await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 1));
    if (socket?.readyState === 1) { try { socket.send(JSON.stringify({ id: ++nextId, method: 'Browser.close' })); } catch { /* closing anyway */ } }
    for (let i = 0; i < 40 && browser.exitCode === null; i++) await sleep(125);
    if (browser.exitCode === null) browser.kill();
    server.close();
    server.closeAllConnections?.();
}
process.exit(failed ? 1 : 0);
