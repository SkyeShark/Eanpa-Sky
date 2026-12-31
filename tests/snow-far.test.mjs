import test from 'node:test';
import assert from 'node:assert/strict';
import {T, Vec, pictures} from './fixtures/shader-numbers.mjs';
import {makeRainSurfaceField} from '../engine/rain_surface_field.js';

// Where snow lies beyond the sheet with thickness. The picture from above is made here of a land of numbers;
// the engine's own shader code asks it.
const GROUND = -0.2, DEEP = 0.25, HALF = 72, TEXELS = 768;
const LEAN = 3.4;
/** 90 steps of 20 by 30 cm that climb away from z = 40 */
const stairs = z => z > 40 ? GROUND : Math.min(17.8, GROUND + (Math.floor((40 - z) / 0.3 + 1e-6) + 1) * 0.2);
const rib = x => (x - 52) % 1.6 > 0.7 && (x - 52) % 1.6 < 1.2;
const land = (x, z) => {
    if (Math.abs(x) < 8) return stairs(z);
    if (x > 20 && x < 40 && z > 47.4 && z < 48) return 4.5;                           // a wall
    if (x > -20 && x < -14 && z > 60 && z < 64) return 2.4;                           // a roof, 0.3 m farther out than the wall below it
    if (x > -50 && x < -44 && z > 60 && z < 64) return 2.4;                           // the same over a wall that stands 0.8 m back
    if (x > -30 && x < -25 && z > 60 && z < 61.8) return z < 61.6 ? 1.4 : 0.75;       // a car: the window stands on a shoulder 0.2 m wide
    if (x > 12 && x < 18 && Math.abs(z - 62) < 0.09) return 4;                        // a bough
    if (x > 52 && x < 60 && z > 47.4 && z < (rib(x) ? 48.47 : 48.12)) return 4.5;       // a wall with ribs that stand out by 35 cm (its face lies within a texel, as nearly every wall's does)
    if (x > 44 && x < 50 && z > 60 && z < 62.2) return GROUND + Math.min(0.75, (62.2 - z) * LEAN);      // a plinth whose front leans back
    return GROUND;
};
const above = () => {
    const field = makeRainSurfaceField(T, new T.Scene(), {radius:HALF, resolution:TEXELS}), {camera, uniforms:u, target} = field;
    camera.coordinateSystem = T.WebGPUCoordinateSystem; camera.position.set(3, 256, 60); camera.lookAt(3, 0, 60);
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    u.viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.inverseViewProjection.value.copy(u.viewProjection.value).invert(); u.enabled.value = 1;
    const texel = v => (Math.floor(v * TEXELS) + 0.5) / TEXELS, p = new T.Vector3();
    pictures.set(target.depthTexture, (s, t) => {
        p.set(texel(s) * 2 - 1, 1 - texel(t) * 2, 0.5).applyMatrix4(u.inverseViewProjection.value);
        return [p.setY(land(p.x, p.z)).applyMatrix4(u.viewProjection.value).z, 0, 0, 1];
    });
    pictures.set(target.texture, (s, t) => {
        p.set(texel(s) * 2 - 1, 1 - texel(t) * 2, 0.5).applyMatrix4(u.inverseViewProjection.value);
        const leans = land(p.x, p.z) > GROUND && land(p.x, p.z) < GROUND + 0.75 && p.x > 44 && p.x < 50, l = Math.hypot(1, LEAN); return leans ? [0.5, 0.5 + 0.5 / l, 0.5 + 0.5 * LEAN / l, 1] : [0.5, 1, 0.5, 1];
    });
    /** open: does the sky see the place; buried: does the snow on the ground before it reach up to it (as snow_paint.js asks) */
    return (x, y, z, normal) => { const [open, high] = field.snowAt(new Vec([x, y, z]), new Vec(normal)).d; return {open:open > 0.5, buried:open > 0.5 && high < DEEP && high > -0.3 * DEEP}; };
};
const range = (from, to, step) => Array.from({length:Math.ceil((to - from) / step)}, (_, i) => from + i * step);
const share = (list, of) => list.filter(of).length / list.length, OUT = [0, 0, 1], UP = [0, 1, 0];

test('steps lower than the snow is deep are buried, from the first to the last', () => {
    const at = above(), places = range(0, 89, 1).flatMap(k => [-6.1, 0.4, 6.6].flatMap(x => [0.03, 0.1, 0.18].map(h => [x, GROUND + k * 0.2 + h, 40 - k * 0.3 + 0.0005])));
    assert.equal(share(places, ([x, y, z]) => at(x, y, z, OUT).buried), 1);
});

test('a wall stands in the snow, and only as deep as the snow is', () => {
    const at = above(), along = range(20.5, 39.5, 0.31);
    assert.equal(share(along, x => at(x, GROUND + 0.1, 48.0005, OUT).buried), 1); assert.equal(share(along, x => at(x, GROUND + 0.6, 48.0005, OUT).buried), 0);
});

test('the narrow sides of ribs stand in the snow like the wall behind them: no black slits in the white at their feet', () => {
    const at = above(), sides = range(0, 5, 1).flatMap(k => [[52.7 + k * 1.6 - 0.0005, -1], [53.2 + k * 1.6 + 0.0005, 1]]), all = heights => sides.flatMap(([x, way]) => [48.13, 48.16, 48.18, 48.24, 48.32, 48.44].flatMap(z => heights.map(h => [x, GROUND + h, z, [way, 0, 0]])));
    const low = all([0.03, 0.1, 0.2]), high = all([0.4, 0.8, 2, 3.5]); assert.ok(share(low, p => at(...p).buried) > 0.97, `${(share(low, p => at(...p).buried) * 100).toFixed(0)} % of their feet lie in the snow`); assert.equal(share(high, p => at(...p).buried), 0, 'and nothing above it');
});

test('nothing turns white below eaves, or at a window over a narrow ledge', () => {
    const at = above(), eaves = range(-19.5, -14.5, 0.13).flatMap(x => [2.3, 2.1, 1.9, 1.2, 0.5].map(y => [x, y, 63.7005])), window = range(-29.6, -25.2, 0.13).flatMap(x => [0.8, 0.9, 1.1].map(y => [x, y, 61.6005]));
    const wide = eaves.map(([x, y]) => [x - 30, y, 63.2005]); assert.equal(share(wide, p => at(...p, OUT).buried), 0);
    assert.equal(share(eaves, p => at(...p, OUT).buried), 0); assert.equal(share(window, p => at(...p, OUT).buried), 0);
});

test('a roof keeps the ground bare, a bough does not', () => {
    const at = above(), under = (x0, x1, z0, z1) => range(x0, x1, 0.17).flatMap(x => range(z0, z1, 0.11).map(z => [x, GROUND, z]));
    assert.equal(share(under(-19, -15, 60.8, 63.3), p => at(...p, UP).open), 0); assert.equal(share(under(12.5, 17.5, 61.7, 62.3), p => at(...p, UP).open), 1);
});

test('a plinth that leans back stands in the snow up to its depth, and no scrap of white hangs higher on it', () => {
    const at = above(), l = Math.hypot(1, LEAN), face = (h, n) => range(44.4, 49.6, 0.07).map(x => [x, GROUND + h, 62.2 - h / LEAN + 0.0005, n]), out = [0, 1 / l, LEAN / l];
    for (const h of [0.33, 0.45, 0.6, 0.7]) assert.equal(share(face(h, out), p => at(...p).buried), 0, `${h} m up`);
    for (const h of [0.03, 0.12, 0.2]) assert.equal(share(face(h, out), p => at(...p).buried), 1, `${h} m up`);
});
