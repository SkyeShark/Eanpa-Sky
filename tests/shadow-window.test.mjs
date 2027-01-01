import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from './fixtures/real-shaders.mjs';
import {shadowWindow} from '../src/shadow_window.js';
import {rockShade} from '../src/rock_shade.js';
import {Cpu} from './fixtures/real-passes.mjs';
import {SHADE_LAYER} from '../src/bush_shade.js';

const HALF = 190, TEXELS = 4096;
/** the sample scene's sun and a viewer; high, from: where the sun stands, in degrees */
const stage = (high, from) => {
    const scene = new T.Scene(), sun = new T.DirectionalLight(), camera = new T.PerspectiveCamera(62, 16 / 9, 0.1, 4000), e = high * Math.PI / 180, a = from * Math.PI / 180, way = new T.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    sun.shadow.mapSize.set(TEXELS, TEXELS); Object.assign(sun.shadow.camera, {near:-200, far:420, left:-HALF, right:HALF, top:HALF, bottom:-HALF}); sun.shadow.camera.updateProjectionMatrix(); sun.position.copy(way).multiplyScalar(120);
    const around = shadowWindow(T, sun, {half:HALF}); scene.add(around.carrier);
    /** stands at x, z and looks so many degrees to the left of north, as the page does it every frame */
    const stand = (x, z, yaw, pitch = 0) => { camera.position.set(x, 1.8, z); camera.rotation.set(pitch, yaw * Math.PI / 180, 0, 'YXZ'); camera.updateMatrixWorld(true); const moved = around.update(camera); scene.updateMatrixWorld(true); sun.shadow.updateMatrices(sun); return moved; };
    /** where a place of the land lies in the map, in texels, and how far from the shadow's camera */
    const where = (x, z, y = 0) => { const v = new T.Vector3(x, y, z).applyMatrix4(sun.shadow.camera.matrixWorldInverse); return [(v.x / HALF + 1) * TEXELS / 2, (v.y / HALF + 1) * TEXELS / 2, -v.z]; };
    return {scene, sun, camera, way, around, stand, where};
};

test('wherever one walks, the land around and ahead lies in the sun\'s shadow map, and nothing of it stirs when the map goes along', () => {
    for (const [high, from] of [[38, 130], [14, 90], [88, 10]]) {
        const {sun, way, around, stand, where} = stage(high, from), marks = [[3.1, -7.7], [410.2, 95.5], [-900.4, 1200.8]]; let last = null;
        for (let k = 0, x = 0, z = 96, yaw = 0; k < 900; k++) {
            yaw = Math.sin(k / 70) * 200; const ahead = [-Math.sin(yaw * Math.PI / 180), -Math.cos(yaw * Math.PI / 180)]; x += ahead[0] * 1.7; z += ahead[1] * 1.7; const moved = stand(x, z, yaw, Math.sin(k / 9) * 0.5);
            for (const far of [-45, 0, 120, 240]) { const [u, v] = where(x + ahead[0] * far, z + ahead[1] * far); assert.ok(u > 0 && u < TEXELS && v > 0 && v < TEXELS, `${far} m ahead at step ${k}: texel ${u.toFixed(0)}, ${v.toFixed(0)}`); }
            const now = marks.map(([mx, mz]) => where(mx, mz)); if (last && moved) now.forEach((m, i) => [0, 1].forEach(c => { const by = m[c] - last[i][c]; assert.ok(Math.abs(by - Math.round(by)) < 2e-3, `the map slides by ${by} texels`); })); last = now;
        }
        assert.ok(around.stats.moves > 10 && around.stats.moves < 120, `${around.stats.moves} moves on 1.5 km`); const s = sun.getWorldPosition(new T.Vector3()).sub(sun.target.getWorldPosition(new T.Vector3())).normalize(); assert.ok(s.distanceTo(way) < 1e-6, 'the light still comes from the sun');
    }
});

test('whatever throws a shadow into the window lies in the map as well, however low the sun stands and wherever one looks', () => {
    for (const high of [8, 14, 38]) for (const from of [90, 200]) {
        const {sun, way, stand} = stage(high, from), v = new T.Vector3(); for (let yaw = 0; yaw < 360; yaw += 15) {
            stand(62, -76, yaw); const {position} = sun.parent; for (const [x, z] of [[62, -76], [position.x, position.z], [position.x + 60, position.z - 50]]) for (const tall of [3, 12, 24]) {
                // the top of something that tall, whose shadow falls just there
                const k = tall / way.y; v.set(x + way.x * k, tall, z + way.z * k).applyMatrix4(sun.shadow.matrix); assert.ok(v.z > 0 && v.z < 1, `sun at ${high} degrees, looking ${yaw}: what stands ${tall} m high is cut off (${v.z.toFixed(3)})`);
            }
        }
    }
});

test('at the camp\'s gate it shows the camp as it always did, and small turns leave it where it is', () => {
    const {around, stand, where} = stage(38, 130); stand(0, 96, 0); assert.ok(Math.hypot(around.carrier.position.x, around.carrier.position.z) < 8, `its middle lies at ${around.carrier.position.toArray().map(v => v.toFixed(1))}`);
    for (const [x, z] of [[-34, 20], [34, -28], [0, -170], [0, 120]]) { const [u, v, far] = where(x, z); assert.ok(u > 0 && u < TEXELS && v > 0 && v < TEXELS && far > 1 && far < 420, `${x}, ${z}`); }
    for (let k = 0; k < 200; k++) stand(Math.sin(k / 7) * 3, 96 + Math.cos(k / 5) * 3, Math.sin(k / 11) * 18, Math.sin(k / 3)); assert.equal(around.stats.moves, 1);
    assert.equal(stand(0, 96, 0, -Math.PI / 2), true, 'who looks straight down stands in the middle'); assert.ok(Math.abs(around.carrier.position.z - 96) < 0.2);
});

test('all rocks together are one still body for the sun\'s camera alone; pebbles throw no shadow', () => {
    const stone = new T.BoxGeometry(1, 1, 1), at = (x, size) => ({geometry:stone, matrix:new T.Matrix4().compose(new T.Vector3(x, size / 2, 0), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), x), new T.Vector3(size, size, size))});
    const mesh = rockShade(T, [at(0, 2), at(9, 0.2), at(20, 5)]), p = mesh.geometry.attributes.position, box = new T.Box3().setFromBufferAttribute(p); assert.equal(mesh.userData.rocks, 2); assert.equal(mesh.geometry.index.count, 2 * stone.index.count); assert.equal(p.count, 2 * stone.attributes.position.count);
    assert.ok(Math.abs(box.max.y - 5) < 1e-5 && box.min.x < -0.9 && box.max.x > 22); assert.ok(Math.max(...mesh.geometry.index.array) < p.count); const second = new T.Vector3().fromBufferAttribute(p, mesh.geometry.index.getX(stone.index.count)); assert.ok(second.x > 15, 'the second rock\'s faces are its own');
    // seen along the sun's rays its outline is that of the rocks, and it lies a hand behind their faces; the side toward the sun is drawn
    const {sun, stand} = stage(38, 130); stand(0, 20, 0); const camera = sun.shadow.camera, c = Object.assign(new Cpu(), {camera}).corners(mesh, camera), o = c.at.builtinClipSpace[0], v = new T.Vector3(), depth = 620; for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).project(camera); const [x, y, , w] = [0, 1, 2, 3].map(k => c.all[i * c.width + o + k]), at = new T.Vector3(x / w, y / w, 0); assert.ok(Math.abs(at.x - v.x) < 1e-5 && Math.abs(at.y - v.y) < 1e-5, 'its outline stays');
        const shifted = new T.Vector3().fromBufferAttribute(p, i).addScaledVector(camera.getWorldDirection(new T.Vector3()), 0.16).project(camera).z, z = c.all[i * c.width + o + 2] / w; assert.ok(Math.abs(z - shifted) < 2e-5 || Math.abs(z - (shifted + 1) / 2) < 2e-5, `${z}, ${shifted}, ${depth}`);
    }
    assert.equal(mesh.material.shadowSide, T.FrontSide);
    assert.ok(mesh.castShadow && !mesh.receiveShadow && mesh.layers.mask === 1 << SHADE_LAYER && mesh.userData.noWet && mesh.userData.noSnow && mesh.userData.noRainOcclusion); assert.equal(rockShade(T, []).visible, false);
});
