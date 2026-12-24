import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {makeSpatialCloudPass} from '../src/cloudspatial.js';

// The checks in qa/ run in a browser on a graphics card, so nobody sees at once when a
// uniform or a method they use gets another name. This reads them and looks every name up.
test('what the scripts in qa/ ask of the sky, the weather and the cloud display exists', async () => {
    const w = await makeWorld('earth', {cloudDisplayCapture:{width:1024, height:160, bands:40}}), {sky, weather} = w;
    const pass = makeSpatialCloudPass(T, {backend:{}, getRenderTarget:() => null}, w.camera, {div:2}); pass.attach(w.scene, sky);
    sky._celestialModule = null;            // set by a world that brings its own star
    weather.setWeather('rain');
    const names = (...objects) => new Set(objects.flatMap(Object.keys));
    const facade = await readFile(new URL('../src/weathersky.js', import.meta.url), 'utf8');       // the demo's `_weather` stands in front of the weather
    const uniforms = names(sky.uniforms, weather.uniforms, weather.mist.uniforms, weather.surfaceField.uniforms, sky.cloudVolume.funnel.uniforms);
    const rules = [
        [/(?:\b_sky|\bf\.sky|\blook\.sky|__skyFixture\.sky)\??\.(\w+)/g, names(sky)],
        [/(?:\b_weather|\bf\.weather|\blook\.weather|__skyFixture\.weather)\??\.(\w+)/g, {has:name => names(weather).has(name) || new RegExp(`\\b${name}\\b`).test(facade)}],
        [/(?:\b_spatialClouds|\bf\.spatial|\blook\.spatial)\??\.(\w+)/g, names(pass)],
        [/captureStats\??\.(\w+)/g, names(pass.captureStats)],
        [/cloudShadowMap\??\.stats\.(\w+)/g, names(sky.cloudShadowMap.stats)],
        [/\b(?:sky|_sky|weather|_weather|w)\.uniforms\??\.(\w+)/g, uniforms],
    ];
    const missing = [], folder = new URL('../qa/', import.meta.url);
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
    const w = await makeWorld('earth'), page = await readFile(new URL('../index.html', import.meta.url), 'utf8');
    const offered = [...page.match(/id="weather"[\s\S]*?<\/select>/)[0].matchAll(/value="(\w+)"/g)].map(m => m[1]).filter(name => name !== 'none');
    assert.deepEqual(offered.toSorted(), Object.keys(w.weather.WEATHER).filter(name => name !== 'clear').toSorted());
    w.dispose();
});
