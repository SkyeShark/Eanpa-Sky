import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T, makeWorld} from './fixtures/real-shaders.mjs';
import {Cpu} from './fixtures/real-passes.mjs';

// The whole material of a host's land, as the graphics card gets it: light, wetness, snow, cloud shadow, mist, dust and the rain of
// a storm in one shader. Here it is run on numbers over a small picture of a wide plain that rises toward the horizon.
const W = 48, H = 27;
const plain = async () => {
    const w = await makeWorld('earth', {hours:15}), {scene, camera, sky, weather, sun} = w, cpu = new Cpu({width:W, height:H}); let t = 2;
    camera.aspect = W / H; camera.updateProjectionMatrix(); camera.position.set(0, 1.8, 0); camera.lookAt(-600, 30, 0); camera.updateMatrixWorld(true);
    const land = new T.PlaneGeometry(9000, 9000, 60, 60).rotateX(-Math.PI / 2), p = land.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, Math.max(0, Math.hypot(p.getX(i), p.getZ(i)) - 300) * .05); land.computeVertexNormals();
    const mesh = new T.Mesh(land, new T.MeshStandardNodeMaterial({color:0x8a5a3a, roughness:.95})); scene.add(mesh); weather.wrapMaterial(mesh.material, mesh); sky.wrapCloudShadows(mesh);
    const world = {lit:true, lights:[sun, ...scene.children.filter(o => o.isLight && o !== sun)], scene, camera, fogNode:weather.mist.fogNode({color:new T.Color(.5, .6, .7), density:T.uniform(1e-4)})};
    // (no passes are drawn here: the shadow of the clouds is clear, and nothing stands between the land and the sky)
    for (const [, u] of cpu.compile(mesh, world).fragment.textureOf) { const x = u?.node?.value; if (/cloud-column|rain-surface-depth/.test(x?.name ?? '')) cpu.kept.set(x, {d:new Float32Array(4).fill(1), w:1, h:1, c:x.isDepthTexture ? 1 : 4, linear:false}); }
    return {...w, step(dt, n = 1) { for (let i = 0; i < n; i++) { t += dt; sky.update(t, camera); weather.update(t, camera); } },
        /** mean colour of a row of the picture, 0 the horizon .. 1 the viewer's feet */
        look() { scene.updateMatrixWorld(true); const into = {d:new Float32Array(W * H * 4), w:W, h:H, c:4, type:T.FloatType}, {pixels} = cpu.mesh(mesh, camera, into, {depth:new Float32Array(W * H).fill(1), world}); assert.ok(pixels > 500, `${pixels} pixels of land`); assert.ok(into.d.every(v => Number.isFinite(v) && v >= 0 && v < 20), 'a number that is none');
            return share => { const y = Math.round(H * (.52 + .44 * share)), s = [0, 0, 0]; let n = 0; for (let x = 0; x < W; x++) { const k = (y * W + x) * 4; if (into.d[k + 3]) { n++; for (let c = 0; c < 3; c++) s[c] += into.d[k + c]; } } return s.map(v => v / n); }; }};
};
const light = ([r, g, b]) => r * .2126 + g * .7152 + b * .0722, blue = ([r, , b]) => b / r;

test('it runs in every weather, and the farther, the more of its air lies before the land', async () => {
    const w = await plain();
    for (const name of Object.keys(w.weather.WEATHER)) { w.weather.setWeather(name, 1); w.step(.1, 12); const row = w.look(); assert.ok(light(row(1)) > .05 && light(row(0)) > .05, `${name}: black land`); assert.ok(blue(row(0)) >= blue(row(1)) * .98, `${name}: ${blue(row(0)).toFixed(2)} far, ${blue(row(1)).toFixed(2)} near`); }
    w.weather.dispose(); w.sky.dispose();
});
test('land behind the line of a coming storm lies behind its rain, and land behind a wall of dust in dust', async () => {
    const w = await plain(); w.weather.setWeather('stormfront', 1); w.weather.stormFront.clear(); w.weather.stormFront.start(w.camera, {distance:150, heading:Math.PI}); w.weather.stormFront.pace = 0; w.step(.1, 120);         // (its rain hangs 300 m behind the line, that row of the picture lies at 1100)
    const {curtain, front} = w.weather.mist.uniforms, storm = w.look(), on = curtain.value.w; assert.ok(on > .9); curtain.value.w = 0; const dry = w.look(); curtain.value.w = on;
    assert.ok(light(storm(0)) < light(dry(0)) * .97 && blue(storm(0)) > blue(dry(0)), `far: ${light(storm(0)).toFixed(3)} with its rain, ${light(dry(0)).toFixed(3)} without`); assert.ok(Math.abs(light(storm(1)) / light(dry(1)) - 1) < .02, 'before the line nothing changes');
    w.weather.setWeather('fair', 1); w.step(.1, 5); const before = w.look()(0); w.weather.transitionTo('sandstorm', 1, 45); for (let i = 0; i < 900 && !(front.value.w && -front.value.y < 400); i++) w.step(.05);
    const dust = w.look(); assert.ok(light(dust(0)) < light(before) && blue(dust(0)) < .75, `${dust(0).map(v => v.toFixed(3))}`); assert.ok(blue(dust(1)) < .35, 'the ground at the viewer\'s feet is still bare'); w.weather.dispose(); w.sky.dispose();
});
