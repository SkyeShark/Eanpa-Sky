// A local server and a hidden browser for one run of a tool. No window opens, the
// profile is its own, and close() ends everything that was started here.
//
//   const browser = await openHiddenBrowser({ size: [960, 540] });
//   await browser.go('/qa/weather-look.html?automated=1');
//   await browser.evaluate('look.errors');          // a promise is awaited
//   await browser.close();
//
// overlay: a folder whose files are served instead of the checkout's
// mounts:  {'/name': folder}, folders outside the checkout that a page may read
// soft:    the processor draws, for a machine or a moment without a graphics card
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.ktx2': 'image/ktx2' };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const ROOT = fileURLToPath(new URL('../', import.meta.url));

/** Only the server, for looking at the pages in a browser of your own. */
export async function serveFolder({ root = ROOT, overlay = '', mounts = {} } = {}) {
    const checkout = resolve(root);
    const server = createServer(async (request, response) => {
        const whole = decodeURIComponent(new URL(request.url, 'http://x').pathname);
        const mount = Object.keys(mounts).find((name) => whole.startsWith(name + '/'));
        const base = mount ? resolve(mounts[mount]) : checkout, asked = mount ? whole.slice(mount.length) : whole;
        const path = resolve(base, '.' + (asked.endsWith('/') ? asked + 'index.html' : asked));
        if (path !== base && !path.startsWith(base + sep)) { response.writeHead(403).end(); return; }
        try {
            const own = overlay && !mount && resolve(overlay, '.' + path.slice(base.length));
            const body = own ? await readFile(own).catch(() => readFile(path)) : await readFile(path);
            response.writeHead(200, { 'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
            response.end(body);
        } catch { response.writeHead(404).end(); }
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    return { origin: `http://127.0.0.1:${server.address().port}`, close() { server.close(); server.closeAllConnections?.(); } };
}

export async function openHiddenBrowser({ root = ROOT, overlay = '', mounts = {}, size = [1280, 720], soft = false,
    profile = soft ? '.artifacts/look-soft-browser' : '.artifacts/look-browser', onMessage = () => {} } = {}) {
    const server = await serveFolder({ root, overlay, mounts }), { origin } = server;
    // The profile is kept between runs: it holds only the browser's shader cache.
    const folder = resolve(root, profile), portFile = resolve(folder, 'DevToolsActivePort');
    await mkdir(folder, { recursive: true });
    await rm(portFile, { force: true });
    const launch = () => spawn(process.env.BROWSER_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        ['--headless=new', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${folder}`, '--no-first-run',
            '--no-default-browser-check', '--disable-background-networking', '--enable-unsafe-webgpu',
            // A page nobody sees gets the lowest priority from Chrome and starves on a busy machine.
            '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
            ...(soft ? ['--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
            '--mute-audio', `--window-size=${size[0]},${size[1]}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
    let browser = launch(), socket = null, nextId = 0;
    const pending = new Map();
    const close = async () => {
        if (socket?.readyState === 1) { try { socket.send(JSON.stringify({ id: ++nextId, method: 'Browser.close' })); } catch { /* closing anyway */ } }
        for (let i = 0; i < 40 && browser.exitCode === null; i++) await sleep(125);
        if (browser.exitCode === null) browser.kill();
        for (const call of pending.values()) { clearTimeout(call.timer); call.reject(new Error('The browser was closed')); }
        pending.clear();
        server.close();
    };
    const send = (method, params = {}, timeoutMs = 240000) => new Promise((done, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} gave no answer for ${Math.round(timeoutMs / 1000)} s`)); }, timeoutMs);
        pending.set(id, { done, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression, timeoutMs) => {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
    };
    try {
        let port = null;
        for (let i = 1; i < 480 && !port; i++) {
            await sleep(125);
            // While an earlier browser with this profile is still closing, a new one gives up at once.
            if (i % 80 === 0 && browser.exitCode !== null) browser = launch();
            port = (await readFile(portFile, 'utf8').catch(() => '')).split('\n')[0] || null;
        }
        if (!port) throw new Error('The browser did not start');
        const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
        socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((done, reject) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', reject, { once: true }); });
        socket.addEventListener('message', ({ data }) => {
            const m = JSON.parse(data), call = pending.get(m.id);
            if (m.method === 'Runtime.exceptionThrown') onMessage('exception', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
            if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
                onMessage(m.params.type, m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
            }
            if (!call) return;
            clearTimeout(call.timer);
            pending.delete(m.id);
            if (m.error) call.reject(new Error(JSON.stringify(m.error))); else call.done(m.result);
        });
        await send('Runtime.enable');
        await send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
    } catch (error) { await close(); throw error; }
    return { origin, send, evaluate, close, go: (path) => send('Page.navigate', { url: origin + path }) };
}
