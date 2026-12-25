import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, parts, faults} from './fixtures/real-shaders.mjs';
import {makeRingTile} from '../src/ring_relief.js';

// On the ring the clouds follow the band, which is another path through the same shaders; and its planet is one of its own.
test('no shader of the ring reads a value before it is written', async () => {
    const w = await makeWorld('ringworld'), shaders = {};
    for (const name of ['background', 'reflection bake', 'clouds', 'clear way', 'shadow map', 'your material']) shaders[name] = await parts[name](w);
    shaders.tornado = shaderOf(w, w.scene.getObjectByName('weather_tornado'));
    assert.deepEqual(faults(shaders), []);
    w.dispose();
});

const log = console.log; console.log = () => {};
await import('../engine/ringworld.js');
const picture = (name, data = new Uint8Array(64 * 16 * 4).fill(120), width = 64, height = 16) => Object.assign(new T.DataTexture(data, width, height), {name, wrapS:T.RepeatWrapping, generateMipmaps:true, minFilter:T.LinearMipmapLinearFilter});
const half = (width, height, fill) => Uint16Array.from({length:width * height * fill.length}, (_, i) => T.DataUtils.toHalfFloat(fill[i % fill.length]));
const textures = () => { const tile = makeRingTile(32); return {swell:Object.assign(new T.DataTexture(half(16, 8, [0, 1, 0, 1]), 16, 8, T.RGBAFormat, T.HalfFloatType), {name:'swell', wrapS:T.RepeatWrapping}), repeat:3, ground:picture('ground'), relief:picture('relief'), panels:picture('panels'), tile:picture('tile', tile.data, 32, 32),
    heights:new T.DataTexture(new Uint16Array(64 * 16).fill(T.DataUtils.toHalfFloat(0.5)), 64, 16, T.RedFormat, T.HalfFloatType)}; };
const ringIn = async (w, opts = {}, given = textures()) => {
    const ring = await globalThis.makeRingworld({textures:given, opts:{localReliefBlend:[700, 2000], ...opts}});
    ring.group.position.set(0, 4940, 0); ring.bindWeather(null, w?.sky ?? null); w?.scene.add(ring.group); ring.group.updateMatrixWorld(true); ring.update(1);
    return ring;
};
const meshes = ring => ({weather:new T.Mesh(new T.PlaneGeometry(2, 2), ring.cloudField.material), land:ring.band, rims:ring.walls, farRims:ring.walls.getObjectByName('ring_far_rims'), halo:ring.walls.getObjectByName('ring_halo'), clouds:ring.clouds.children[0]});

test('land, sea, rims, halo, far clouds and the picture of their weather: no read before a write, and textures to spare on every graphics card', async () => {
    const w = await makeWorld('ringworld'), ring = await ringIn(w);
    const shaders = Object.fromEntries(Object.entries(meshes(ring)).map(([name, mesh]) => [name, shaderOf(w, mesh)]));
    assert.deepEqual(faults(shaders), []);
    for (const [name, {fragment}] of Object.entries(shaders)) {
        const count = (fragment.match(/var\s+\w+\s*:\s*texture_/g) ?? []).length;
        assert.ok(count <= 12, `${name} reads ${count} textures`);
    }
    w.dispose();
});

test('a ring without a sky, a tile, panels or relief still has shaders', async () => {
    const w = await makeWorld('ringworld'), {tile, panels, ...bare} = textures(), ring = await ringIn(null, {geometryRelief:false, waves:false, footVeil:false, inscatterEnabled:false}, bare);
    assert.equal(meshes(ring).farRims, undefined, 'a camera outside of the air sees the whole wall, no strips');
    ring.walls.geometry.computeBoundingBox();
    assert.ok(ring.walls.geometry.boundingBox.max.y > 4900, 'the wall goes all the way round');
    const shaders = Object.fromEntries(Object.entries(meshes(ring)).filter(([, mesh]) => mesh).map(([name, mesh]) => [name, shaderOf(w, mesh)]));
    assert.deepEqual(faults(shaders), []);
    w.dispose();
});

test('the ring follows the sky: its noon lies opposite the sun, towns light up at night and can be turned off', async () => {
    const w = await makeWorld('ringworld'), ring = await ringIn(w), halo = ring.walls.getObjectByName('ring_halo'), center = ring.arcLight.center.value;
    assert.ok(Math.abs(center.y - 4921.660888671875) < 0.01 && Math.abs(center.z + 0.458740234375) < 0.01, 'the axis stays where local eclipses expect it');
    w.sky.setTime(12); ring.update(2); assert.equal(halo.visible, false, 'nothing glows beside the arc by day');
    assert.ok(ring.eclipseK(w.sky.sunDir, 2) <= 1);
    w.sky.setTime(0); ring.update(3); assert.equal(halo.visible, true);
    assert.equal(ring.settlementLights, 1); ring.settlementLights = 0; assert.equal(ring.settlementLights, 0); ring.update(4);
    const {image} = ring.info.portrait; assert.equal(image.data.length, image.width * image.height * 4);
    w.dispose();
});
console.log = log;
