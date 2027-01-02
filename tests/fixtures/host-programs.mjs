// The same program of a host, run with and without `jobs.together` (JobQueue, vendor/three/EANPA_PATCHES.md) on a card that takes the rules of WebGPU seriously. It must come out the same.
import test from 'node:test'; import assert from 'node:assert/strict';
import {strictGPU, page, mix, plainName} from './card-by-the-rules.mjs';
export const three = new URL('../../vendor/three/', import.meta.url).href;
const quiet = {error:console.error, warn:console.warn, log:console.log};
export const load = async (file = three + 'three.webgpu.js') => { const W = await import(file); return {...W, ...W.TSL}; };
export const T = await load();
export {strictGPU, page, mix, plainName, test, assert};

/** A world: a strict card and a renderer on it. `said` keeps what three writes to the console. */
export async function world(together, {T:lib = T, options = {}, gpu = strictGPU(), ...more} = {}) {
    const said = []; for (const k of ['error', 'warn']) console[k] = (...a) => said.push(`${k}: ${a.map(String).join(' ')}`);
    const renderer = await gpu.renderer(lib, options), {jobs} = renderer.backend; if (jobs) jobs.together = together;
    const w = {T:lib, gpu, renderer, jobs, said, page, device:gpu.device, ...more,
        eye:(x = 0, y = 2, z = 12) => { const c = new lib.PerspectiveCamera(60, 1, 0.1, 500); c.position.set(x, y, z); c.updateMatrixWorld(true); return c; },
        into:(name, o = {}) => { const t = new lib.RenderTarget(64, 64, {type:lib.HalfFloatType, ...o}); t.texture.name = name; return t; },
        box:(s = 2) => new lib.BoxGeometry(s, s, s), plain:(name, o = {}) => Object.assign(new lib.MeshBasicNodeMaterial(), {name}, o), lit:(name, o = {}) => Object.assign(new lib.MeshStandardNodeMaterial(), {name}, o),
        mesh:(geometry, material, x = 0, y = 0, z = 0) => { const m = new lib.Mesh(geometry, material); m.position.set(x, y, z); m.frustumCulled = false; return m; },
        look:(target, scene, camera) => { renderer.setRenderTarget(target); renderer.render(scene, camera); renderer.setRenderTarget(null); },
        token:target => renderer.backend.get(target.texture ?? target).texture?.token(0, 0) ?? null};
    await page.frame(); return w;
}
/** Runs a program(w) in both ways (and once before that, unseen: some nodes of three are made when they are first asked for). Returns [with, without]. */
export async function both(program, settings = {}) {
    const run = async together => { const w = await world(together, settings); w.seen = []; w.told = gpu => gpu.trace; const start = {trace:w.gpu.trace.length, errors:w.gpu.errors.length}; await program(w); for (let i = 0; i < 4; i++) await page.frame(); Object.assign(console, quiet); return {w, seen:w.seen, trace:w.gpu.trace.slice(start.trace), errors:w.gpu.errors.slice(start.errors), said:w.said}; };
    await run(false); return [await run(true), await run(false)];
}
/** What is different between two runs, as text (nothing if the card was told the same and whoever looked saw the same). */
export function difference(a, b) {
    const out = [], n = Math.max(a.trace.length, b.trace.length); for (let i = 0; i < n && out.length < 6; i++) if (a.trace[i] !== b.trace[i]) out.push(`job ${i}\n      with    ${a.trace[i]}\n      without ${b.trace[i]}`);
    for (let i = 0; i < Math.max(a.seen.length, b.seen.length); i++) if (JSON.stringify(a.seen[i]) !== JSON.stringify(b.seen[i])) out.push(`seen ${i}\n      with    ${JSON.stringify(a.seen[i])}\n      without ${JSON.stringify(b.seen[i])}`);
    const e = list => list.map(x => `${x.to}: ${x.message.replace(/(renderPipeline_[^"]*?|bindingBuffer)_?\d+/g, '$1')}`).join('\n              '); if (e(a.errors) !== e(b.errors)) out.push(`errors\n      with    ${e(a.errors) || 'none'}\n      without ${e(b.errors) || 'none'}`);
    return out.join('\n    ');
}
/** program(w) is run in both ways. `valid`: three and the host make no fault in it (then there is none without). `also(with, without, t)` looks closer. */
export const same = (title, program, {valid = true, options, also} = {}) => test(title, async t => {
    const [a, b] = await both(program, {options}), d = difference(a, b); if (valid) assert.deepEqual(b.errors, [], 'the program is a valid one'); also?.(a, b, t);
    if (d) { for (const line of d.split('\n').slice(0, 14)) t.diagnostic(line.slice(0, 330)); assert.fail('the card was told something else, or whoever looked saw something else (see above)'); }
});
