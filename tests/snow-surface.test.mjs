import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, faults} from './fixtures/real-shaders.mjs';
import {snowShading} from '../engine/snow_shading.js';
import {makeSnowSurface} from '../engine/snow_surface.js';

/** Bumpy ground, a box with a flat roof, a row of prints: a field that is only a formula. */
export const formulaField = () => {
    const bumps = xz => xz.x.mul(0.7).sin().mul(xz.y.mul(0.9).cos()).mul(0.2);
    const roof = xz => xz.x.sub(6).abs().lessThan(2).and(xz.y.abs().lessThan(1.5));
    // one straight piece of the roof's edge, from both sides
    const piece = side => [4, side * 0.05, 4, side * -0.05, 1, 0, 1, 0, 2.5, 2.5, 1, 1, 1, 1, side, 0, side > 0 ? 2.5 : 0, side > 0 ? 2.5 : 0];
    return {
        top:T.Fn(([xz]) => T.vec2(T.select(roof(xz), 2.5, bumps(xz)).add(0.2), 0.2)),
        slope:T.Fn(([xz, d]) => T.vec2(bumps(xz.add(T.vec2(d, 0))).sub(bumps(xz.sub(T.vec2(d, 0)))), bumps(xz.add(T.vec2(0, d))).sub(bumps(xz.sub(T.vec2(0, d))))).div(T.float(d).mul(2)).mul(T.select(roof(xz), 0, 1))),
        edge:T.Fn(([xz]) => { const d = T.min(T.float(2).sub(xz.x.sub(6).abs()), T.float(1.5).sub(xz.y.abs())).clamp(-0.4, 0.4); return T.vec4(d, d.negate(), 2.5, d.abs()); }),
        away:T.Fn(([xz]) => T.min(T.float(2).sub(xz.x.sub(6).abs()).abs(), 0.5)),
        hems:{data:new Float32Array([...piece(1), ...piece(-1)]), count:2, version:1},
        uniforms:{wind:T.uniform(new T.Vector2())},
        support:T.Fn(([xz]) => T.select(roof(xz), 2.5, bumps(xz))),
        lying:T.Fn(([xz]) => {
            const d = T.length(T.vec2(T.fract(xz.x.div(0.7)).sub(0.5).mul(0.7), xz.y.sub(1))), print = T.smoothstep(0.05, 0.08, d).oneMinus();
            return T.vec4(T.float(0.2).sub(print.mul(0.12)), print.mul(0.12), print, 1);
        }),
    };
};
const nearly = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, `${what}: ${a}, not ${b}`);

test('the shader of the snow reads nothing that was not written, and few textures', async () => {
    const w = await makeWorld('earth');
    const surface = makeSnowSurface(T, {field:formulaField(), shading:snowShading(T)});
    w.camera.position.set(4, 2, 6); w.camera.lookAt(4, 0, 0); w.camera.updateMatrixWorld(true);
    w.scene.add(surface.mesh); surface.update(w.camera);
    const plain = shaderOf(w, surface.mesh, {lit:true}), alongEdges = shaderOf(w, surface.hem, {lit:true});
    w.sky.wrapCloudShadows(surface.mesh);
    const inTheWeather = shaderOf(w, surface.mesh, {lit:true});
    assert.deepEqual(faults({plain, alongEdges, inTheWeather}), []);
    if (process.env.SNOW_SHADERS) for (const [name, {vertex, fragment}] of Object.entries({plain, alongEdges})) console.log(`---- ${name}\n${vertex}\n${fragment}`);
    assert.equal(surface.stats.hems, 2); assert.equal(surface.hem.visible, true);
    assert.deepEqual(plain.textures.filter(name => !/DFG/i.test(name) && name !== 'without a name'), []);
    assert.ok(inTheWeather.textures.includes('cloud-column-transmittance'), 'clouds throw their shadows on snow');
    surface.dispose(); w.dispose();
});

test('the net has no gaps between its rings and stands still while the viewer walks', () => {
    const surface = makeSnowSurface(T, {field:formulaField(), shading:snowShading(T), quality:{cell:0.04, side:12, levels:4}});
    const camera = new T.PerspectiveCamera(120, 2, .1, 500), ring = surface.mesh.geometry.getAttribute('snowRing');
    const corners = new Set();
    for (const x of [0, 0.013, 0.31, 0.32, 4.777, -311.4]) {
        camera.position.set(x, 30, 0); camera.lookAt(x, 0, 0.01); camera.updateMatrixWorld(true);
        surface.update(camera);
        const largest = surface.stats.largest;
        for (let i = 0; i < surface.stats.squares; i++) {
            const [cx, cz, size] = ring.array.subarray(i * 4, i * 4 + 4);
            // every corner of a ring is a corner of the world's own net of that size
            nearly(cx / size, Math.round(cx / size), 1e-2, 'by x'); nearly(cz / size, Math.round(cz / size), 1e-2, 'by z');
            corners.add(`${size.toFixed(3)}`);
            if (size < largest * 0.75) nearly(cx / size / 2, Math.round(cx / size / 2), 1e-2, 'every second corner is one of the next ring');
        }
    }
    assert.ok(corners.size >= 3);
    surface.dispose();
});

test('squares behind the viewer are not drawn', () => {
    const surface = makeSnowSurface(T, {field:formulaField(), shading:snowShading(T)});
    const camera = new T.PerspectiveCamera(50, 16 / 9, .1, 500);
    camera.position.set(3, 1.7, -2); camera.lookAt(30, 0, -2); camera.updateMatrixWorld(true);
    surface.update(camera);
    assert.ok(surface.stats.squares < surface.stats.allSquares, `${surface.stats.squares} of ${surface.stats.allSquares}`);
    camera.position.set(-4, 1.7, -2); camera.lookAt(30, 0, -2); camera.updateMatrixWorld(true); surface.update(camera);
    assert.equal(surface.stats.hems, 2, 'the roof ahead has its rim');
    camera.lookAt(-30, 0, -2); camera.updateMatrixWorld(true); surface.update(camera);
    assert.equal(surface.stats.hems, 0, 'and behind the viewer nothing is spent on it');
    assert.ok(surface.stats.triangles < 130000, `${surface.stats.triangles} triangles`);
    surface.dispose();
});
