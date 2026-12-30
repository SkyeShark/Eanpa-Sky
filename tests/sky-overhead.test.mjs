import test from 'node:test';
import assert from 'node:assert/strict';
import {numberSky, luminance, Num} from './fixtures/number-sky.mjs';

// Whatever is drawn by compass direction runs together in one point overhead. There the sky may have clouds, but no
// lines: what is fine in it at 45 degrees must have nothing to do with what is fine at 55, straight above it. (Seen in
// closed skies: in a broken one the clouds themselves reach from one height to the other.)
const N = 240, around = (see, up) => Array.from({length:N}, (_, i) => luminance(see(i * 360 / N, up)));
const fine = row => row.map((v, i) => { let s = 0; for (let k = -3; k <= 3; k++) s += row[(i + k + N) % N]; return v / (s / 7) - 1; });
/** how strong the pattern is that both heights share, in thousandths of the light */
const shared = (a, b) => 1000 * Math.sqrt(Math.max(0, a.reduce((s, v, i) => s + v * b[i], 0) / N));
const settled = name => ({weather}) => weather.setWeather(name, 1);

test('no strands of rain run together overhead', async () => {
    const {see} = await numberSky(settled('rain'), {hours:17}), both = shared(fine(around(see, 45)), fine(around(see, 55)));
    assert.ok(both < 0.45, `lines of ${both.toFixed(2)} thousandths of the light lead up to the zenith`);
});

test('far off, rain still falls in strands', async () => {
    // (what is seen at 5 degrees under a deck at 650 m hangs four kilometres away and more)
    const {see} = await numberSky(settled('rain')), low = fine(around(see, 4)), above = fine(around(see, 5.2));
    assert.ok(shared(low, above) > 3, `${shared(low, above).toFixed(1)} thousandths`);
});

test('banks of mist lie unevenly near by, and draw no straight lines through land and sky', async () => {
    // (a plane wave has no end: along its crests it was seen undiminished, one straight line for each)
    const M = 720;
    for (const name of ['snow', 'fog', 'blizzard', 'sandstorm']) {
        const {numberMist:mist, org, way} = await numberSky(settled(name)), depths = metres => Array.from({length:M}, (_, i) => mist.depth(org, way(i * 360 / M, 0), new Num(metres)).v);
        for (const metres of [400, 1200]) {
            const v = depths(metres), mean = v.reduce((a, b) => a + b, 0) / M, bend = Math.max(...v.map((x, i) => Math.abs(x - (v[(i + 4) % M] + v[(i + M - 4) % M]) / 2))) / mean;
            assert.ok(bend < 0.04, `${name}: over ${metres} m the mist changes by ${(bend * 100).toFixed(0)} % within two degrees`);
        }
        const near = depths(45), mean = near.reduce((a, b) => a + b, 0) / M, spread = Math.sqrt(near.reduce((a, x) => a + (x - mean) ** 2, 0) / M) / mean;
        assert.ok(spread > (name === 'snow' ? 0.05 : 0.14), `${name}: near by it is as even as a wall, ${spread.toFixed(2)}`);
    }
});
