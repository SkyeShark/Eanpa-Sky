import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld, shaderOf, quad, faults} from './fixtures/real-shaders.mjs';
import {makeEnergyShield, shieldHits} from '../engine/energy_shield.js';
import {cloudShapeTextures} from '../engine/cloud_shapes.js';

const unit = (x, y, z) => new T.Vector3(x, y, z).normalize(), night = unit(0.3, -0.7, -0.6), noon = unit(0.3, 0.8, -0.5), moon = unit(0.6, 0.6, -0.4);

test('the same moment always holds the same hits, and rock falls only by night and only from somewhere', () => {
    const at = (t, more) => shieldHits(t, {star:night, ...more});
    assert.deepEqual(at(107.3), at(107.3));
    const count = (star, rock) => { let all = 0, stones = 0, most = 0; for (let t = 0; t < 1200; t += 1) { const hits = shieldHits(t, {star, rock}); most = Math.max(most, hits.length); all += hits.length; stones += hits.filter(h => h.rock).length; } return {all, stones, most}; };
    assert.equal(count(night, null).stones, 0); assert.equal(count(noon, moon).stones, 0);
    const {all, stones, most} = count(night, moon); assert.ok(stones > all * 0.25 && stones < all * 0.8, `${stones} of ${all}`); assert.ok(most <= 6);
});

test('a hit does not jump: it comes from afar, strikes, spreads and fades', () => {
    let before = new Map(), landed = 0;
    for (let i = 0; i < 12000; i++) {
        const now = new Map(shieldHits(i / 30, {star:night, rock:moon, burst:() => 0.5}).map(h => [h.seed, h]));
        for (const [seed, h] of now) {
            const was = before.get(seed); assert.ok(Object.values(h).flat().every(v => v === null || Number.isFinite(+v)));
            if (was) { assert.equal(h.x, was.x); assert.equal(h.z, was.z); assert.equal(h.strength, was.strength); assert.ok(Math.abs(h.age - was.age - 1 / 30) < 1e-6); if (was.age < 0 && h.age >= 0) landed++; }
            else if (i) assert.ok(h.rock ? h.age < -0.9 : h.age < 0.05, 'it begins at its beginning, a rock on its way');
        }
        for (const [seed, h] of before) if (!now.has(seed)) assert.ok(h.left < 0.01 || h.age > 5, 'it is gone when nothing is left of it');
        before = now;
    }
    assert.ok(landed > 20);
});

test('its shader reads nothing before it is written, looks up little, and none of it for the film alone', async () => {
    const w = await makeWorld('earth'), noise = T.texture3D(cloudShapeTextures(T).billows), shield = makeEnergyShield(T, {noise}), colour = T.vec3(0.38, 0.95, 1.3), shaders = {};
    shield.update(12, {star:night, rock:moon});
    for (const [name, node] of Object.entries({whole:d => shield.light(d, colour).add(shield.fall(d)), film:d => shield.light(d, colour, false)})) {
        const material = new T.MeshBasicNodeMaterial(); material.colorNode = T.Fn(() => node(T.normalize(T.positionLocal).toVar()))(); shaders[name] = shaderOf(w, quad(material));
    }
    assert.deepEqual(faults(shaders), []);
    const looks = text => (text.match(/textureSample/g) ?? []).length; assert.equal(looks(shaders.film.fragment), 2); assert.equal(looks(shaders.whole.fragment), 3, 'the third one only while filaments run');
    assert.ok(!/for \(/.test(shaders.film.fragment)); w.weather.dispose(); w.sky.dispose();
});
