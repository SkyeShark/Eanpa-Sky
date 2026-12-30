import test from 'node:test';
import assert from 'node:assert/strict';
import './fixtures/real-shaders.mjs';
import {T, Vec, Num} from './fixtures/shader-numbers.mjs';
const {bentStalk, windOnPlant, FLORA_SPECIES} = await import('../src/mojave_flora.js');

// Grass and bushes of the sample scene in the wind: a blade is no rubber band.
const GRASS = FLORA_SPECIES.galleta_dry.wind, TALL = 0.43;
/** where a place `high` metres up a blade of `tall` goes; swing: -1 .. 1 of its sway */
const place = (speed, swing, {base, gust, flutter}, high, tall) => { const {lean, most, more} = windOnPlant(speed, base), h = high / tall, sway = swing * (base + gust) * more + 0.1 * flutter * swing; const {aside, sinks} = bentStalk(T, new Vec([sway * h * h + lean * h * high, 0]), new Num(high), new Num(most)); return [aside.d[0], high - sinks.v]; };

test('a blade keeps its length in every wind', () => {
    for (const speed of [0, 1.6, 7, 15, 21, 60]) for (let swing = -1; swing <= 1.001; swing += 0.1) for (const high of [0.02, 0.2, TALL]) { const [x, y] = place(speed, swing, GRASS, high, TALL); assert.ok(Math.abs(Math.hypot(x, y) / high - 1) < 1e-6, `${(Math.hypot(x, y) / high).toFixed(2)} times as long in ${speed} m/s`); assert.ok(y > 0); }
});
test('in a light air it nods, in a gale it lies over with the wind and shakes there', () => {
    const tips = speed => Array.from({length:41}, (_, i) => place(speed, Math.sin(i / 41 * 2 * Math.PI), GRASS, TALL, TALL)[0] / TALL), fair = tips(1.6), gale = tips(19), mean = v => v.reduce((a, b) => a + b, 0) / v.length;
    assert.ok(Math.max(...fair.map(Math.abs)) < 0.5 && Math.abs(mean(fair)) < 0.05); assert.ok(mean(gale) > 0.3, `leans by ${mean(gale).toFixed(2)}`); assert.ok(Math.max(...gale) - Math.min(...gale) > 0.2, 'and moves');
});
test('a stiff bush only leans, and in a light air it moves as it was made to', () => {
    const stiff = Object.values(FLORA_SPECIES).map(s => s.wind).reduce((a, b) => a.base < b.base ? a : b), [gale] = place(21, 0, stiff, 1.2, 1.2), [light] = place(1.6, 1, stiff, 1.2, 1.2);
    assert.ok(gale / 1.2 > 0.1 && gale / 1.2 < 0.5, `leans by ${(gale / 1.2).toFixed(2)}`); assert.ok(Math.abs(light / ((stiff.base + stiff.gust) * windOnPlant(1.6).more + 0.1 * stiff.flutter) - 1) < 0.15);
});
