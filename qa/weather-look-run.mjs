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
// Whatever eval returns is saved beside the picture as text.
// A view with "page": "demo" is taken in the full demo instead. There yaw is
// the player's own, in degrees, and "wait" the seconds to let it run first.
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openHiddenBrowser, serveFolder } from './hidden-browser.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const root = resolve(option('--root', fileURLToPath(new URL('../', import.meta.url))));
const overlay = option('--overlay', '');
const ownProfile = option('--profile', '');
const lookPage = option('--page', '') || 'qa/weather-look.html';
const size = option('--size', '1920x1080').split('x').map(Number);
const serveOnly = args.includes('--serve');
const soft = args.includes('--soft') && args.splice(args.indexOf('--soft'), 1);     // on the processor, without a graphics card
const [viewsFile, out] = args;
if (!serveOnly && (!viewsFile || !out)) throw new Error('Use: weather-look-run.mjs views.json out-folder, or --serve');
const views = serveOnly ? [] : JSON.parse(await readFile(viewsFile, 'utf8'));
if (!serveOnly) await mkdir(out, { recursive: true });

if (serveOnly) { console.log((await serveFolder({ root, overlay })).origin); await new Promise(() => {}); }

const { origin, send, evaluate, close } = await openHiddenBrowser({ root, overlay, size, soft: !!soft, profile: ownProfile || undefined,
    mounts: Object.assign({}, ...views.map((view) => view.mount ?? {})),
    onMessage: (kind, text) => console.log(`page ${kind}: ${text.slice(0, 1200)}`) });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const shot = async (format = 'png') => Buffer.from((await send('Page.captureScreenshot',
    { format, ...(format === 'jpeg' ? { quality: 95 } : {}), captureBeyondViewport: false })).data, 'base64');

const report = [];
let failed = false;
try {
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
        await ready(300);
        for (const [id, value] of [['quality', view.quality ?? 'balanced'], ['skybox', view.sky ?? 'earth']]) {
            await set(id, value);
            await sleep(700);
            await ready(300);
        }
    };
    const applyDemo = async (view) => {
        await evaluate(`(() => {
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
            if (system.uniforms.snowCover) system.uniforms.snowCover.value = system.state.def.snow ?? 0;
            if (at) globalThis._c.position.set(...at);
            Object.assign(globalThis._look, { yaw: ${(view.yaw ?? 0) * Math.PI / 180}, pitch: ${(view.pitch ?? 6) * Math.PI / 180}, vyaw: 0, vpitch: 0 });
        })()`);
        if (view.eval) await evaluate(view.eval);
        await sleep((view.wait ?? 4) * 1000);
        return { preset: await evaluate('_sky.state.preset') };
    };
    for (const view of views) {
        if (view.page === 'demo') {
            const key = `demo|${view.sky ?? 'earth'}|${view.quality ?? 'balanced'}|${view.query ?? ''}`, begun = Date.now();
            if (loaded !== key) { await openDemo(view); loaded = key; console.log(`demo ready: ${key} in ${((Date.now() - begun) / 1000).toFixed(1)} s`); }
            const info = await applyDemo(view);
            await evaluate("for (const id of ['panel', 'controls']) document.getElementById(id).style.display = 'none'");
            await writeFile(resolve(out, `${view.name}.png`), await shot());
            const entry = { name: view.name, ...info, fps: await evaluate("document.getElementById('fps').textContent + ' ' + document.getElementById('ms').textContent"),
                errors: await evaluate("[...document.body.children].filter((e) => e.style?.zIndex === '99' && e.style.display !== 'none').map((e) => e.textContent.trim().slice(0, 1500)).filter(Boolean)") };
            if (entry.errors.length) { failed = true; console.log(`${view.name}: ERRORS ${entry.errors.join(' | ')}`); }
            report.push(entry);
            console.log(`${view.name}: ${entry.fps}`);
            continue;
        }
        const pageKey = `${view.sky ?? 'earth'}|${view.quality ?? 'balanced'}|${view.query ?? ''}`;
        const started = Date.now();
        if (loaded !== pageKey) {
            await send('Page.navigate', { url: `${origin}/${lookPage}?automated=1&sky=${view.sky ?? 'earth'}&quality=${view.quality ?? 'balanced'}${view.query ?? ''}` });
            for (let i = 0; ; i++) {
                await sleep(400);
                const state = await evaluate('({ready: !!globalThis.look?.ready, text: document.getElementById("status")?.textContent ?? ""})').catch(() => null);
                if (state?.ready) break;
                if (i > (soft ? 420 : 170) || /error|invalid|failed/i.test(state?.text ?? '')) throw new Error('The look page did not start: ' + (state?.text ?? 'no answer').slice(0, 3000));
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
    }
} catch (error) { failed = true; console.error(String(error?.stack ?? error)); }
finally {
    await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 1));
    await close();
}
process.exit(failed ? 1 : 0);
