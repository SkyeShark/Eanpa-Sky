// Every check of the sky that needs a graphics card, one after the other in one hidden
// browser. One line each; the full answers are kept as JSON.
//
//   node qa/run-contracts.mjs                    all of them, in under six minutes
//   node qa/run-contracts.mjs rain shield        those whose name contains one of these words, in that order
//   node qa/run-contracts.mjs --list             what each one proves
//
// --demo      also the two that need the whole demo world, which takes minutes to start
// --out       folder for the answers (.artifacts/contracts)
// --minutes   stop after this long (6, with --demo 20); a check that had no time to run counts as failed
// --soft      on the processor, for trying one without a graphics card. Slow; with small pictures only
// --size, --root, --overlay, --profile   as in weather-look-run.mjs
//
// A check is a file qa/<name>-contract.js: one expression that is evaluated in the page and
// returns { pass, checks: [{ name, pass, ... }] } or simply { pass, ...numbers }.
// Two pages serve them. `fixture` (sky-fixture.html) has the whole reflection pipeline over
// plain shapes. `look` (weather-look.html) has open country and shows what a visitor sees.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openHiddenBrowser } from './hidden-browser.mjs';

const FIXTURE = 'fixture', LOOK = 'look', DEMO = 'demo';
/** page, its query, state: what the fixture shows before the check begins, proves: one line */
export const CONTRACTS = [
    { name: 'cloud-snapshot', page: FIXTURE, proves: 'a capture that takes many frames keeps the numbers it began with' },
    { name: 'cloud-panorama', page: FIXTURE, proves: 'the panorama appears only when complete, and shows every direction where it belongs' },
    { name: 'cloud-panorama-motion', page: FIXTURE, proves: 'between two captures the panorama moves with the wind, the viewer and the clouds\' distance' },
    { name: 'shadow-publication', page: FIXTURE, proves: 'a new cloud shadow map fades in over the old one' },
    { name: 'shadow-motion', page: FIXTURE, state: { clouds: 'cumulus', tod: 17.7 }, proves: 'a new cloud shadow map never makes a shadow jump' },
    { name: 'rain-accumulation', page: FIXTURE, proves: 'water gathers and dries where the rain cells stood' },
    { name: 'rain-surface', page: FIXTURE, proves: 'roofs, slopes, cut-outs and moving parts shelter what is below them' },
    { name: 'rain-cell', page: FIXTURE, state: { weather: 'sunshower' }, proves: 'drops ring on puddles only under a cloud that rains' },
    { name: 'wet-normal', page: FIXTURE, state: { weather: 'rain' }, proves: 'water smooths the ground and drying brings its relief back' },
    { name: 'impact-smoke', page: FIXTURE, proves: 'the smoke of a strike looks the same far from the origin' },
    { name: 'instanced-tangent', page: FIXTURE, proves: 'instances take light and relief like single objects' },
    { name: 'ambient-occlusion', page: FIXTURE, proves: 'corners lose skylight and nothing else' },
    { name: 'ambient-packing', page: FIXTURE, proves: 'normals and object numbers survive their packing' },
    { name: 'reflection-motion', page: FIXTURE, proves: 'the motion that carries reflections along is right to a tenth of a pixel' },
    { name: 'weather-warmup', page: FIXTURE, proves: 'no weather has to build a shader when it begins' },
    { name: 'clear-way', page: LOOK, proves: 'the pass that looks ahead for clear air changes nothing in the picture' },
    { name: 'cloud-shadow', page: LOOK, proves: 'shadows on the ground belong to the clouds in the sky, with a storm line and a tornado too' },
    { name: 'frame-history', page: LOOK, proves: 'no picture holds anything of the pictures before it' },
    { name: 'falling', page: LOOK, proves: 'rain, snow and sand can be seen' },
    { name: 'mist', page: LOOK, proves: 'a far hill fades into the grey that stands behind it' },
    { name: 'reflected-sky', page: LOOK, proves: 'what is reflected is the sky that is seen' },
    { name: 'every-weather', page: LOOK, proves: 'no weather leaves a pixel without a number or a black sky' },
    { name: 'shader-reads', page: LOOK, proves: 'no running shader reads a value before it is written' },
    { name: 'cached-cloud-live', page: LOOK, quality: 'performance', proves: 'light, lightning, wind and steps show at once, long before a new panorama' },
    { name: 'live-clouds', page: LOOK, quality: 'performance', proves: 'a storm is drawn live, and the panorama comes back without a trace of it' },
    { name: 'shield', page: LOOK, sky: 'shieldworld', proves: 'clouds hide the lattice where they stand, and their shadows never touch it' },
    { name: 'clear-way', page: LOOK, sky: 'ringworld', proves: 'the same on the ring, whose clouds follow the band' },
    { name: 'cloud-shadow', page: LOOK, sky: 'ringworld', proves: 'the same on the ring' },
    { name: 'legacy-reflection', page: FIXTURE, query: '&legacy_reflections=1', proves: 'the older reflection path still finds its hits' },
    { name: 'demo-quality', page: DEMO, quality: 'performance', query: '&weather=rain&cloud-type=cumulus', proves: 'the whole demo changes its tier while it runs' },
    { name: 'fence-normal', page: DEMO, quality: 'balanced', proves: 'the walls keep whole normals from every side' },
];

/** a check that runs on several pages carries the name of the sky too */
const called = (c) => c.sky && CONTRACTS.filter((other) => other.name === c.name).length > 1 ? `${c.name}-${c.sky}` : c.name;
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const flag = (name) => { const i = args.indexOf(name); return i >= 0 && !!args.splice(i, 1); };
const root = resolve(option('--root', fileURLToPath(new URL('../', import.meta.url)))), overlay = option('--overlay', '');
const soft = flag('--soft'), demo = flag('--demo'), list = flag('--list'), minutes = Number(option('--minutes', demo ? '20' : '6'));
const size = option('--size', '960x540').split('x').map(Number), profile = option('--profile', undefined);
const out = resolve(option('--out', resolve(root, '.artifacts/contracts')));
const place = (c) => args.findIndex((word) => called(c).includes(word));       // in the order they are named
const wanted = CONTRACTS.filter((c) => (demo || c.page !== DEMO) && (!args.length || place(c) >= 0)).sort((a, b) => place(a) - place(b));
if (list || !wanted.length) {
    if (!wanted.length && !list) console.error('No check is called that (those of the demo need --demo). There are:');
    for (const c of CONTRACTS) console.log(`${called(c).padEnd(24)} ${c.proves}`);
    process.exit(list ? 0 : 1);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms)), began = Date.now(), seconds = () => (Date.now() - began) / 1000;
const left = () => minutes * 60000 - (Date.now() - began);
await mkdir(out, { recursive: true });
const messages = [];
const browser = await openHiddenBrowser({ root, overlay, size, soft, profile, onMessage: (kind, text) => messages.push(`${kind}: ${text.slice(0, 1500)}`) });

const query = (c) => `sky=${c.sky ?? 'earth'}&quality=${c.quality ?? 'balanced'}${c.query ?? ''}${soft ? '&lean=1' : ''}`;
const PAGES = {
    [FIXTURE]: { path: (c) => `/qa/sky-fixture.html?automated=1&${query(c)}`,
        state: '({ ready: globalThis.__skyFixture?.ready === true, text: document.getElementById("error")?.textContent ?? "", at: document.getElementById("progress")?.textContent })',
        before: (c) => `__skyFixture.reset(${JSON.stringify(c.state ?? {})})`, errors: '__skyFixture.errors.splice(0)' },
    [LOOK]: { path: (c) => `/qa/weather-look.html?automated=1&${query(c)}`,
        state: '({ ready: globalThis.look?.ready === true, at: document.getElementById("status")?.textContent.slice(0, 200), text: globalThis.look?.ready ? "" : (globalThis.look?.errors ?? []).join(" ") || (/error|failed|invalid/i.exec(document.getElementById("status")?.textContent ?? "") ? document.getElementById("status").textContent : "") })',
        before: () => '0', errors: 'look.errors.splice(0)' },
    [DEMO]: { path: (c) => `/?automated=1&benchmark=1&skybox=${c.sky ?? 'earth'}&tod=10.5&quality=${c.quality}${c.query ?? ''}`,
        state: `({ ready: document.getElementById('boot')?.style.display === 'none', at: document.getElementById('boot')?.textContent,
            text: [...document.body.children].filter((e) => e.style?.zIndex === '99').map((e) => e.textContent).join('') })`,
        before: () => '0', errors: "[...document.body.children].filter((e) => e.style?.zIndex === '99' && e.style.display !== 'none').map((e) => e.textContent.trim()).filter(Boolean)" },
};
const key = (c) => `${c.page} ${query(c)}`;
/** pages that did not start, and why: nothing else is tried on them */
const broken = new Map();
let loaded = null, failed = 0;
const open = async (c) => {
    if (loaded === key(c)) return;
    if (broken.has(key(c))) throw new Error('its page did not start, see above');
    loaded = null;
    const from = Date.now(), page = PAGES[c.page];
    let told = from;
    await browser.go(page.path(c));
    for (;;) {
        await sleep(300);
        const now = await browser.evaluate(page.state, 30000).catch(() => null);
        if (now?.ready) break;
        if (Date.now() - told > 30000) { told = Date.now(); console.log(`      ... ${key(c)} is still starting after ${Math.round((told - from) / 1000)} s${now?.at ? `: ${now.at}` : now ? '' : ' and does not answer'}`); }
        const why = now?.text ? now.text.slice(0, 1500) : left() < 0 ? `not ready in time${now?.at ? ` (at "${now.at}")` : ''}` : '';
        if (why) { broken.set(key(c), why); throw new Error(`The page ${key(c)} did not start: ${why}`); }
    }
    loaded = key(c);
    console.log(`      page ${key(c)}, ${((Date.now() - from) / 1000).toFixed(1)} s`);
};
const words = (error) => String(error?.stack ?? error).split('\n').slice(0, 3).join(' ').slice(0, 300);
/** what to say about a check that failed: its failed parts, or its numbers */
const told = (result) => {
    const parts = (result.checks ?? result.results ?? result.records ?? []).filter?.((c) => c.pass === false) ?? [];
    return (parts.length ? parts.slice(0, 4).map((c) => `${c.name ?? c.kind ?? ''} ${JSON.stringify(c, (k, v) => k === 'name' || k === 'pass' ? undefined : typeof v === 'number' ? Number(v.toPrecision(4)) : v).slice(0, 160)}`).join('; ')
        : JSON.stringify(result, (k, v) => typeof v === 'number' ? Number(v.toPrecision(4)) : v)).slice(0, 600);
};
try {
    for (const c of wanted) {
        let result = null, note = '';
        const from = Date.now();
        try {
            if (left() < 0) throw new Error(`not run: ${minutes} minutes are over`);
            await open(c);
            const start = Date.now(), page = PAGES[c.page];
            await browser.evaluate(page.before(c));
            result = await browser.evaluate(await readFile(resolve(overlay || root, `qa/${c.name}-contract.js`), 'utf8'), Math.max(5000, Math.min(left() + 5000, c.page === DEMO ? 900000 : 240000)));
            result.seconds = (Date.now() - start) / 1000;
            result.pageErrors = await browser.evaluate(page.errors);
            if (result.pageErrors.length) note = 'errors of the page: ' + result.pageErrors.join(' | ').slice(0, 400);
        } catch (error) { note = words(error); if (/no answer/.test(note)) loaded = null; }
        const pass = (result?.pass ?? result?.passed) === true && !note;
        if (!pass) { failed++; note ||= told(result ?? {}); }
        await writeFile(resolve(out, `${called(c)}.json`), JSON.stringify({ name: called(c), page: key(c), date: new Date().toISOString(), pass, note, result }, null, 1) + '\n');
        const count = result?.checks?.length;
        console.log(`${pass ? 'pass ' : 'FAIL '} ${called(c).padEnd(24)} ${((Date.now() - from) / 1000).toFixed(1).padStart(5)} s  ${pass ? count ? `${count} checks` : '' : note}`);
    }
} finally {
    await writeFile(resolve(out, 'messages.txt'), messages.join('\n'));
    await browser.close();
}
console.log(`${wanted.length - failed} of ${wanted.length} passed in ${seconds().toFixed(0)} s; answers in ${out.replaceAll('\\', '/')}`);
process.exit(failed ? 1 : 0);
