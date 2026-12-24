import test from 'node:test';
import assert from 'node:assert/strict';
import {access, readFile, readdir} from 'node:fs/promises';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {makeSpatialCloudPass} from '../src/cloudspatial.js';
import {skyQualityPresets} from '../engine/quality_presets.js';

// The checks in qa/ run in a browser on a graphics card, and the guides are read by people:
// nobody sees at once when something they name is called differently, or has another size.
const root = new URL('../', import.meta.url), read = name => readFile(new URL(name, root), 'utf8');

test('what the scripts in qa/ ask of the sky, the weather and the cloud display exists', async () => {
    const w = await makeWorld('earth', {cloudDisplayCapture:{width:1024, height:160, bands:40}}), {sky, weather} = w;
    const pass = makeSpatialCloudPass(T, {backend:{}, getRenderTarget:() => null}, w.camera, {div:2}); pass.attach(w.scene, sky);
    sky._celestialModule = null;            // set by a world that brings its own star
    weather.setWeather('rain');
    const names = (...objects) => new Set(objects.flatMap(Object.keys));
    const facade = await read('src/weathersky.js');       // the demo's `_weather` stands in front of the weather
    const uniforms = names(sky.uniforms, weather.uniforms, weather.mist.uniforms, weather.surfaceField.uniforms, sky.cloudVolume.funnel.uniforms);
    const rules = [
        [/(?:\b_sky|\bf\.sky|\blook\.sky|__skyFixture\.sky)\??\.(\w+)/g, names(sky)],
        [/(?:\b_weather|\bf\.weather|\blook\.weather|__skyFixture\.weather)\??\.(\w+)/g, {has:name => names(weather).has(name) || new RegExp(`\\b${name}\\b`).test(facade)}],
        [/(?:\b_spatialClouds|\bf\.spatial|\blook\.spatial)\??\.(\w+)/g, names(pass)],
        [/captureStats\??\.(\w+)/g, names(pass.captureStats)],
        [/cloudShadowMap\??\.stats\.(\w+)/g, names(sky.cloudShadowMap.stats)],
        [/\b(?:sky|_sky|weather|_weather|w)\.uniforms\??\.(\w+)/g, uniforms],
    ];
    const missing = [], folder = new URL('qa/', root);
    let looked = 0;
    for (const file of (await readdir(folder)).filter(name => /\.m?js$/.test(name))) {
        const source = await readFile(new URL(file, folder), 'utf8');
        for (const [pattern, known] of rules) for (const [text, name] of source.matchAll(pattern)) { looked++; if (!known.has(name)) missing.push(`${file}: ${text}`); }
    }
    assert.ok(looked > 200, 'the patterns still find something to look up');
    assert.deepEqual([...new Set(missing)], []);
    pass.dispose(); w.dispose();
});

test('every weather can be asked for by the tools that run through all of them', async () => {
    const w = await makeWorld('earth'), page = await read('index.html');
    const offered = [...page.match(/id="weather"[\s\S]*?<\/select>/)[0].matchAll(/value="(\w+)"/g)].map(m => m[1]).filter(name => name !== 'none');
    assert.deepEqual(offered.toSorted(), Object.keys(w.weather.WEATHER).filter(name => name !== 'clear').toSorted());
    w.dispose();
});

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

test('the picture of the ice clouds holds both channels that the shader reads', () => {
    // (a grey picture would count every trail twice and show no veil and no halo)
    const png = readFileSync(new URL('../assets/weather/cirrus_ice_trails.png', import.meta.url));
    assert.equal(png.toString('latin1', 1, 4), 'PNG'); assert.equal(png[25], 2, 'colour type RGB');
    const made = JSON.parse(readFileSync(new URL('../assets/weather/cirrus_ice_trails.json', import.meta.url), 'utf8'));
    assert.equal(png.readUInt32BE(16), made.size); assert.match(made.channels, /^r: trails, g: veil/);
});
