import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {THREE as T, makeWorld, shaderOf, parts, faults} from './fixtures/real-shaders.mjs';
import {makeShieldworld} from '../src/shieldworld.js';
import {PACE} from '../engine/shattered_moon.js';

// The red giant and its shield. What they do is a calendar worked out from the time alone, so
// that every picture of one moment is the same; what they cost is counted in the real shaders.

/** a giant on a sky that is only a direction to its star. hour: 12 noon, 18 sunset */
const giant = async (opts = {}, hour = 14) => {
    const up = Math.sin((hour - 6) / 12 * Math.PI) * 62 * Math.PI / 180;
    const sky = {sunDir:new T.Vector3(Math.cos(up), Math.sin(up), 0), uniforms:{sunDiscI:{value:48}, sunGlowI:{value:1}, tanHalfFov:{value:0.5}}};
    const rg = await globalThis.makeRedGiant({opts});
    rg.attach({scene:new T.Scene(), sky});
    return Object.assign(rg, {sky});
};
/** everything the shaders are told about a moment, as numbers */
const moment = (rg, t) => {
    rg.update(t);
    const u = rg.uniforms, some = (array, n) => array.array.slice(0, n).flatMap(v => v.toArray());
    return {arcs:some(u.arcs, u.arcCount.value * 3), spots:some(u.spots, u.spotCount.value), hits:some(u.hits, u.hitCount.value * 3), press:u.press.value.toArray(), flash:rg.flash};
};
const arcsOf = rg => Array.from({length:rg.uniforms.arcCount.value}, (_, i) => { const [a, , c] = [0, 1, 2].map(k => rg.uniforms.arcs.array[i * 3 + k]); return {x:a.x, y:a.y, wide:a.z, high:a.w, light:c.x, limb:c.y}; });

test('the same moment always holds the same star and the same hits', async () => {
    const rg = await giant(), other = await giant(), first = moment(rg, 107.3);
    for (const t of [3, 5000, 12.5, 86400]) moment(rg, t);
    assert.deepEqual(moment(rg, 107.3), first);
    assert.deepEqual(moment(other, 107.3), first);
    assert.ok(first.arcs.length && first.hits.length && first.spots.length);
    assert.equal(rg.sky.uniforms.sunDiscI.value, 0, 'the giant takes the place of the sun');
    assert.equal(rg.sky.uniforms.sunGlowI.value, 0);
});

test('arcs rise from nothing and fall back to nothing, at every hour of a long visit', async () => {
    const rg = await giant(), dt = 1 / 30;
    for (const start of [0, 640, 90000]) {
        let before = null, seen = 0, most = 0;
        for (let i = 0; i < 6000; i++) {
            rg.update(start + i * dt);
            const arcs = arcsOf(rg);
            assert.ok([...arcs.flatMap(a => Object.values(a))].every(Number.isFinite));
            most = Math.max(most, ...arcs.map(a => a.high)); if (arcs.length) seen++;
            // their places are fixed, or drift with the star: the nearest one of the frame before is the same arc
            if (before) for (const [now, was] of [[arcs, before], [before, arcs]]) for (const a of now) {
                const same = was.reduce((best, b) => Math.hypot(a.x - b.x, a.y - b.y) < Math.hypot(a.x - (best?.x ?? 9), a.y - (best?.y ?? 9)) ? b : best, null);
                const other = same && Math.hypot(a.x - same.x, a.y - same.y) < 0.01 ? same : {light:0, high:0};
                assert.ok(Math.abs(a.light * a.high - other.light * other.high) < 0.004, `an arc jumps at ${start + i * dt} s`);
            }
            before = arcs;
        }
        assert.ok(seen > 6000 * 0.7, 'something nearly always stands on the limb or over the spots');
        assert.ok(most > 0.2 && most < 0.6, `the highest reach ${most.toFixed(2)} radii`);
    }
});

test('spots stay on the face, come and go slowly and drift with the turning star', async () => {
    const rg = await giant();
    let travelled = 0, before = null, fewest = 9;
    for (let t = 0; t < 4000; t += 2) {
        rg.update(t);
        const spots = rg.uniforms.spots.array.slice(0, rg.uniforms.spotCount.value).map(s => s.clone());
        fewest = Math.min(fewest, spots.length);
        for (const s of spots) assert.ok(s.x * s.x + s.y * s.y < 0.98 && s.z > 0.02 && s.z < 0.15 && s.w > 0 && s.w <= 1);
        if (before?.length && spots.length) travelled += Math.hypot(spots[0].x - before[0].x, spots[0].y - before[0].y) < 0.02 ? 1 : 0;
        before = spots;
    }
    assert.ok(travelled > 1500, 'they drift, and only a new group appears at another place');
    assert.ok(fewest >= 0);
});

test('an eruption on the star raises the hits on the shield, and night leaves only a patter', async () => {
    const mean = async (hour, opts = {}) => {
        const rg = await giant(opts, hour), storm = [0, 0], calm = [0, 0];
        for (let t = 0; t < 4000; t += 0.5) {
            rg.update(t);
            const u = rg.uniforms;
            for (let i = 0; i < u.hitCount.value; i++) {
                const h = u.hits.array[i * 3];
                assert.ok(h.z >= 0 && h.z < 12 && Math.hypot(h.x, h.y) < 90 && u.hits.array[i * 3 + 1].x > 0);
                if (h.z > 0.5) continue;                 // (count each hit as it is born)
                const into = u.burstK.value > 0.8 ? storm : calm; into[0] += h.w; into[1]++;
            }
        }
        return {storm:storm[0] / storm[1], calm:calm[0] / Math.max(1, calm[1]), all:storm[0] + calm[0]};
    };
    const day = await mean(14), night = await mean(23);
    assert.ok(day.storm > day.calm * 1.15, `hits are stronger while an arc stands high (${day.storm.toFixed(2)} against ${day.calm.toFixed(2)})`);
    assert.ok(night.all < day.all * 0.75 && night.all > 0, 'the planet shields the night side');
});

test('a wide star lights the land until the last of it has set, from the middle of what is left', async () => {
    const rg = await giant(), deg = 180 / Math.PI, at = up => rg.lightHeight(up / deg) * deg, wide = rg.angularRadius * deg;
    assert.equal(at(40), 40); assert.ok(Math.abs(at(0) - 0.4244 * wide) < 0.01, 'half set it stands at 7 degrees');
    assert.ok(Math.abs(at(-wide - 5) + 5) < 1e-9);
    let last = at(-60);
    for (let up = -59.9; up < 60; up += 0.1) { const now = at(up); assert.ok(now > last && now - last < 0.12, `${up.toFixed(1)}: from ${last} to ${now}`); last = now; }
    // the picture of the star stays where the star is, whatever the sky's sun does
    const own = rg.direction = new T.Vector3(0.3, -0.1, 0.8); rg.update(3);
    assert.ok(rg.uniforms.starDir.value.distanceTo(own.clone().normalize()) < 1e-9);
});

test('Shieldworld is lit by what is left of its star, which itself stands where the clock says', async () => {
    const kept = {fetch:globalThis.fetch, load:globalThis.loadImageTexture, log:console.log}, pieces = JSON.parse(await readFile(new URL('../assets/moon/moon.json', import.meta.url)));
    const picture = () => Object.assign(new T.DataTexture(new Uint8Array(4), 1, 1), {needsUpdate:true});
    globalThis.fetch = async () => ({arrayBuffer:async () => new ArrayBuffer(8), json:async () => pieces}); globalThis.loadImageTexture = async () => picture(); console.log = () => {};
    const loader = T.TextureLoader.prototype.loadAsync; T.TextureLoader.prototype.loadAsync = async () => picture();
    let world = null;
    try {
        const scene = new T.Scene(), camera = new T.PerspectiveCamera(62, 16 / 9, 0.18, 60000), sun = new T.DirectionalLight(), hemi = new T.HemisphereLight();
        scene.fog = new T.FogExp2(0xffffff, 1e-4); globalThis._asteroidMoon = null;
        world = await makeShieldworld({THREE:T, scene, camera, sun, hemi, loadEngine:async () => {}, quality:{skySamples:64, weather:{}}, hours:15});
        const {sky} = world, star = () => sky._celestialModule.uniforms.starDir.value, deg = v => Math.asin(v.y) * 180 / Math.PI, day = [];
        const at = hour => { world.setTime(hour); world.update(10); return {star:deg(star()), light:deg(sky.sunDir), sun:sun.intensity, exposure:sky.exposure}; };
        assert.ok(Math.abs(at(12).star - 62) < 0.01 && Math.abs(at(12).light - 62) < 0.01, 'at noon both are one');
        const half = at(18);
        assert.ok(Math.abs(half.star) < 0.01 && Math.abs(half.light - 6.8) < 0.1, 'half set, its light comes from 7 degrees');
        assert.ok(half.sun > at(19).sun && at(18.9).light > 0 && at(19.2).light < 0, 'and lasts until the last of it is down');
        assert.ok(globalThis._moonSys.uniforms.sunDir.value.distanceTo(star()) < 1e-9, 'the moon is lit by the star itself');
        at(13); assert.ok(!globalThis._asteroidMoon.visible && world.weatherWarmupObjects().includes(globalThis._asteroidMoon), 'hidden by day, its shaders are built with all others');
        // pieces of it burn up on the shield, but only while it is up
        const falling = hour => { world.setTime(hour); world.update(10); world.update(10); return sky._celestialModule.debris; };
        assert.equal(falling(13), null); assert.ok(falling(1.4).angleTo(globalThis._asteroidMoon.position) < 1e-6);
        // the pieces go on with the hours, evenly and over midnight too, for as long as the moon can be seen
        const hands = hour => { world.setTime(hour % 24); world.update(10); assert.ok(globalThis._asteroidMoon.visible, `up at ${hour % 24}`); return globalThis._moonSys.uniforms.now.value.toArray(); }, further = (a, b) => (a - b + 1.5) % 1 - 0.5;
        let last = hands(23.5); const {hour:turning, again, orbitHours} = PACE;
        for (let hour = 23.55; hour < 27.3; hour += 0.05) { const now = hands(hour); assert.ok(Math.abs(further(now[3], last[3]) - 0.05 * turning / again) < 1e-9 && Math.abs(further(now[2], last[2]) - 0.05 / orbitHours / 12) < 1e-9, `a jump at ${hour}`); last = now; }
        // somebody else sets the sky's clock, as a change of colours does
        at(17.6); sky.setColors({cloud:[1, 0.9, 0.8]}); world.update(11);
        assert.ok(deg(star()) < deg(sky.sunDir) - 1 && Math.abs(deg(sky.sunDir) - at(17.6).light) < 1e-6);
        // by night the shield lights the clouds, a closed deck most of all, and never more from frame to frame
        const clouds = (hour, open) => { sky.uniforms.celestialVisibility.value = open; at(hour); world.update(12); return sky.uniforms.cloudAmbSky.value.clone(); };
        const night = clouds(22, 1), storm = clouds(22, 0);
        world.update(13); assert.ok(sky.uniforms.cloudAmbSky.value.equals(storm) && storm.z > night.z * 1.5, 'the light of the shield does not add up');
        sky.setTime(22); assert.ok(night.y > sky.uniforms.cloudAmbSky.value.y * 1.2); world.update(14); assert.ok(sky.uniforms.cloudAmbSky.value.distanceTo(storm) < 1e-9, 'and is there again when the sky was set anew');
        assert.ok(clouds(13, 0).equals(clouds(13, 1)), 'by day it is nothing beside the star');
        sky.uniforms.celestialVisibility.value = 1;
        for (let hour = 0; hour < 24; hour += 0.25) day.push(at(hour));
        assert.ok(day.flatMap(Object.values).every(Number.isFinite));
    } finally {
        console.log = kept.log; world?.dispose(); T.TextureLoader.prototype.loadAsync = loader;
        globalThis.fetch = kept.fetch; globalThis.loadImageTexture = kept.load;
    }
});

test('the star and the shield can be recoloured, and a host may bring its own calendar or none', async () => {
    const rg = await giant({shieldColor:[1, 0.2, 0.1]});
    assert.equal(rg.setShieldColor([0.1, 2, 0.3]).setStarColor([0.5, 0.7, 1.5]), rg);
    assert.deepEqual(rg._uShieldColor.value.toArray(), [0.1, 2, 0.3]);
    rg.setShieldColor('blue'); assert.deepEqual(rg._uShieldColor.value.toArray(), [0.1, 2, 0.3]);
    for (const flares of [[], [{th:1, rate:0.05, ph0:0.2}], [{th:2, rate:0.02, ph0:0.4, center:[0.2, -0.3]}]]) {
        const own = await giant({flares}), numbers = Object.values(moment(own, 33)).flat();
        assert.ok(numbers.every(Number.isFinite) && own.uniforms.arcs.array.length >= 3 && own.flares === flares);
    }
    const held = await giant({flareBoost:1}); held.update(0);
    assert.ok(arcsOf(held).some(a => a.limb === 1 && a.light === 1), 'for a look at it the first arc can be held at its peak');
    assert.equal((await giant({shield:false})).shield, null);
});

test('one function draws the star for the eye, for the light on the land and for reflections, at the price of a few looks', async () => {
    const rg = await globalThis.makeRedGiant({opts:{shield:true}});
    const w = await makeWorld('shieldworld', {celestial:rg.celestial}), plain = await makeWorld('shieldworld');
    rg.attach({scene:w.scene, sky:w.sky}); rg.update(40);
    const looks = shader => (shader.fragment.match(/textureSample\w*\(/g) ?? []).length;
    for (const name of ['background', 'reflection bake']) {
        const [with_, without] = [await parts[name](w), await parts[name](plain)];
        assert.deepEqual(faults({[name]:with_}), []);
        assert.ok(new Set(with_.textures).size <= 16, `${name} reads ${with_.textures.length} textures`);
        assert.ok(with_.textures.includes('eanpa_cloud_billows') && with_.textures.includes('eanpa_cloud_detail'));
        // three for the surface, two for the edge, one for an arc that is near; in mirrors two more for the glow of the shield
        assert.equal(looks(with_) - looks(without), name === 'background' ? 6 : 8, `${name}: looks into pictures for the star`);
        assert.ok(!/pow\(\s*-/.test(with_.fragment));
    }
    // away from the star nothing of it is computed: all of its looks lie behind one question
    const text = (await parts.background(w)).fragment, gate = text.indexOf('if ( ( dot( nodeVar'), before = text.slice(0, gate);
    assert.ok(gate > 0 && looks({fragment:before}) === looks(await parts.background(plain)), 'the star is asked for once, and all of its looks come after');
    const shield = shaderOf(w, rg.shield);
    assert.deepEqual(faults({shield}), []);
    assert.equal(looks(shield), 3, 'two for the weather of the field; one more while filaments run from a hit');
    w.dispose(); plain.dispose();
});
