import test from 'node:test';
import assert from 'node:assert/strict';
import {access, readFile} from 'node:fs/promises';
import {skyQualityPresets} from '../engine/quality_presets.js';
import {makeWorld} from './fixtures/real-shaders.mjs';

// The guides name files, weathers, settings and numbers. They must be those of today.
const root = new URL('../', import.meta.url), read = name => readFile(new URL(name, root), 'utf8');

test('every weather and every cloud setting of the guide exists, and the other way round', async () => {
    const guide = await read('engine/WEATHER.md'), w = await makeWorld('earth');
    const table = title => { const part = guide.split(`## ${title}`)[1].split(/\n#+ /)[0]; return [...part.matchAll(/^\| `([^|]+?)` \|/gm)].map(m => m[1].match(/\w+/)[0]); };
    assert.deepEqual(table('The weathers').toSorted(), Object.keys(w.weather.WEATHER).toSorted());
    w.weather.setWeather('rain');
    const settings = new Set(Object.values(w.weather.WEATHER).flatMap(weather => Object.keys(weather.over ?? {})));
    for (const name of [...guide.matchAll(/^\| ((?:`\w+`(?:, )?)+) \| /gm)].flatMap(m => [...m[1].matchAll(/`(\w+)`/g)].map(n => n[1]))) {
        if (w.weather.WEATHER[name]) continue;
        const uniform = {start:'cloudStart', height:'cloudHeight'}[name] ?? name;
        assert.ok(settings.has(name) || w.sky.uniforms[uniform], `the guide explains ${name}, which nothing reads`);
    }
    w.dispose();
});

test('the Performance chapter states the numbers of the tier', async () => {
    const guide = await read('docs/SKY_SYSTEM_INTEGRATION.md'), {width, height, bands, refreshSeconds, blendSeconds} = skyQualityPresets().performance.cloudDisplayCapture;
    const words = {9:'nine', 12:'twelve', 6:'six', 10:'ten', 8:'eight', 4:'four', 5:'five', 3:'three', 7:'seven'};
    assert.match(guide, new RegExp(`${width} × ${height}`));
    assert.match(guide, new RegExp(`${bands} horizontal bands`));
    assert.match(guide, new RegExp(`every\\s+${words[refreshSeconds]}\\s+seconds\\s+and\\s+blended\\s+continuously\\s+over\\s+${words[blendSeconds]}`));
    assert.match(guide, new RegExp(`consume\\s+${Math.round(width * height * 10 * 3 / 2 ** 20)} MiB`));
    assert.match(guide, new RegExp(`about ${Math.round(width / 360)} pixels a degree`));
});

test('files that the guides and the engine\'s own comments send a reader to are there', async () => {
    const missing = [];
    for (const name of ['engine/WEATHER.md', 'engine/RAIN.md', 'docs/SKY_SYSTEM_INTEGRATION.md', 'qa/PERFORMANCE.md', 'qa/CONTRACTS.md', 'engine/cloud_volume.js', 'engine/sky_system.js', 'engine/weather_system.js']) {
        for (const [path] of (await read(name)).matchAll(/\b(?:qa|engine|tests|docs)\/[\w./-]+\.(?:m?js|md|html|py)\b/g))
            await access(new URL(path, root)).catch(() => missing.push(`${name}: ${path}`));
    }
    assert.deepEqual(missing, []);
});
