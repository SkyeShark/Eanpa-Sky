import test from 'node:test';
import assert from 'node:assert/strict';
import {Color, HemisphereLight, AmbientLight} from '../vendor/three/three.core.js';
import {layEvenLight} from '../src/even_light.js';

test('even light laid into the sky\'s light falls on every side of a thing as ambient lights would throw it', () => {
    // what three makes of both kinds of light for a surface: between ground and sky by the way it looks, and evenly from everywhere
    const falls = (up, hemi, ...even) => ['r', 'g', 'b'].map(c => (hemi.groundColor[c] + (hemi.color[c] - hemi.groundColor[c]) * (up * .5 + .5)) * hemi.intensity + even.reduce((s, l) => s + l.color[c] * l.intensity, 0));
    for (const strength of [0, .004, .75, 2.4]) {
        const hemi = new HemisphereLight(new Color(.27, .56, 1), new Color(.2, .12, .05), strength), shield = new AmbientLight(new Color(.24, .43, 1), .32), moon = new AmbientLight(0xd06a3c, .22), sides = [-1, -.3, 0, .6, 1], before = sides.map(up => falls(up, hemi, shield, moon));
        const bright = layEvenLight(hemi, [shield.color, shield.intensity], [moon.color, moon.intensity]);
        sides.forEach((up, i) => falls(up, hemi).forEach((v, c) => assert.ok(Math.abs(v - before[i][c]) < 1e-9, `strength ${strength}, looking ${up}: ${v} and not ${before[i][c]}`)));
        assert.ok(Math.abs(bright - [shield, moon].reduce((s, {color:c, intensity:i}) => s + (c.r * .2126 + c.g * .7152 + c.b * .0722) * i, 0)) < 1e-9);
    }
});
