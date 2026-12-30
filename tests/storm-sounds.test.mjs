import test from 'node:test';
import assert from 'node:assert/strict';
import {numberAudio, decibels} from './fixtures/number-audio.mjs';
import {makeStormSounds, noiseLoop, gustAt} from '../src/storm_sounds.js';

// What comes out of the loudspeakers, in plain numbers.
const RATE = 24000;
const listen = (air, seconds = 24, before = null) => {
    const context = numberAudio(RATE), near = context.createGain(), far = context.createGain(), storm = makeStormSounds(context, {near, far}), heard = [];
    if (before) for (let i = 0; i < 80; i++) { storm.update(before); context.render([near, far], 0.1); }
    for (let i = 0; i < seconds * 10; i++) { storm.update(air); heard.push(...context.render([near, far], 0.1)); } return {heard, late:heard.slice(RATE * 6), storm};
};
/** share of the loudness between two frequencies */
const between = (data, lo, hi) => { const n = 2048, f = new Float64Array(n / 2); for (let s = 0; s + n <= data.length && s < n * 40; s += n * 7) for (let k = 1; k < n / 2; k += 2) { let a = 0, b = 0; for (let i = 0; i < n; i += 1) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n), p = 2 * Math.PI * k * i / n; a += data[s + i] * w * Math.cos(p); b += data[s + i] * w * Math.sin(p); } f[k] += a * a + b * b; } let all = 0, part = 0; f.forEach((v, k) => { all += v; const hz = k * RATE / n; if (hz >= lo && hz < hi) part += v; }); return part / all; };

test('a fair day has no storm in it, and nothing is computed for it', () => { const {late, storm} = listen({wind:3.2}, 8); assert.ok(late.every(v => v === 0)); assert.deepEqual(storm.playing, {roar:false, wind:false}); });

test('wind grows with its speed, comes in gusts, and a house keeps most of it out', () => {
    const loud = wind => decibels(listen({wind}).late), [breeze, gale, storm] = [loud(8), loud(14), loud(20)]; assert.ok(breeze < gale - 6 && gale < storm - 1, `${[breeze, gale, storm].map(v => v.toFixed(0))} dB`); assert.ok(storm > -30 && storm < -15);
    const {late} = listen({wind:20}, 40), seconds = Array.from({length:32}, (_, i) => decibels(late.slice(i * RATE, (i + 1) * RATE))); assert.ok(Math.max(...seconds) - Math.min(...seconds) > 5, 'it swells and falls');
    assert.ok(decibels(listen({wind:20, open:0}).late) < storm - 6);
});

test('sand hisses and a blizzard only whispers', () => { const high = air => between(listen(air, 10).late, 2300, 9000); const sand = high({wind:14.7, grains:0.75}), snow = high({wind:17.6, flakes:1}), wind = high({wind:17.6}); assert.ok(sand > 0.12 && sand > snow * 4 && snow > wind * 4, `${[sand, snow, wind].map(v => v.toFixed(3))}`); });

test('a tornado is a rumble one can hear, louder near by, and never too loud', () => {
    const at = {x:0, z:0}, funnel = x => listen({wind:10, tornado:{x, z:0, strength:1}, at}, 12), near = funnel(150), away = funnel(900);
    assert.ok(decibels(near.late) > decibels(away.late) + 8); assert.ok(between(near.late, 40, 1000) > 0.9, 'most of it between 40 and 1000 hertz'); assert.ok(near.heard.every(v => Math.abs(v) < 0.95), 'no clipping');
    const gone = listen({wind:2}, 12, {wind:10, tornado:{x:150, z:0, strength:1}, at}); assert.ok(decibels(gone.late) < -70, 'when it has gone, so has its roar');
});

test('its loops have no seam, and gusts stay between a lull and a gust', () => {
    const {getChannelData, length} = noiseLoop(numberAudio(RATE), 3, 150), d = getChannelData(0); let usual = 0; for (let i = 1; i < length; i++) usual = Math.max(usual, Math.abs(d[i] - d[i - 1])); assert.ok(Math.abs(d[0] - d[length - 1]) <= usual);
    let lo = 1, hi = 0; for (let t = 0; t < 600; t += 0.1) { const g = gustAt(t); lo = Math.min(lo, g); hi = Math.max(hi, g); } assert.ok(lo >= 0 && lo < 0.12 && hi <= 1 && hi > 0.9);
});
