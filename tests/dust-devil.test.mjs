import test from 'node:test';
import assert from 'node:assert/strict';
import {T as Numbers, Vec, screen, num, uniform} from './fixtures/shader-numbers.mjs';
import {makeDustPass} from '../engine/column_pass.js';
import {makeFunnel, makeFunnelUniforms} from '../engine/funnel.js';
import {makeDustDevils} from '../engine/vortex_keeper.js';
import {cloudShapeTextures} from '../engine/cloud_shapes.js';

// The pass that draws a dust devil, run on plain numbers: what one pixel shows of it.
let looking = new Vec([0, 0, -1]);
const T = {...Numbers, getViewPosition:() => looking, cameraWorldMatrix:{mul:v => v}, cameraProjectionMatrix:uniform(new Numbers.Matrix4()), positionGeometry:new Vec([0, 0, 0])};
const {billows, detail} = cloudShapeTextures(T), say = value => uniform(value);
const light = {tanHalfFov:say(Math.tan(31 * Math.PI / 180)), cloudLightDir:say(new T.Vector3(.5, .7, .5)), cloudLightColor:say(new T.Vector3(18, 17, 16)), celestialVisibility:say(1), horizon:say(new T.Vector3(.4, .45, .5)),
    zenith:say(new T.Vector3(.1, .18, .38)), cloudAmbGround:say(new T.Vector3(.1, .08, .06)), hazeDist:say(38000), solarSkyVisibility:say(1)};
const sky = {uniforms:light, tslSkyGradient:() => new Vec([.4, .45, .5])};
/** one that has risen, a hundred metres before the viewer */
const devil = () => {
    const f = makeFunnelUniforms(T); f.foot.value.set(0, 0, -100); f.height.value = 60; f.rGround.value = f.rTop.value = 1; f.dust.value = 1; f.dustRadius.value = 4.4; f.dustHeight.value = 25;
    f.lean.value.set(5, 3); f.sway.value.set(1.1, .8); f.spin.value = -49; f.time.value = 9; return makeFunnel(T, {f, billows:T.texture3D(billows), detail:T.texture3D(detail)});
};
/** how much of the land behind a pixel of its foot hides. `side`, `up`: metres beside and above the foot; `eye`: height of the viewer */
const cover = (funnel, eye, side, up, steps) => {
    screen.eye.d = [0, eye, 0]; const d = [side, up - eye, -100], l = Math.hypot(...d); looking = new Vec(d.map(v => v / l));
    const {material} = makeDustPass(T, {sky, funnel, ...(steps && {steps})}); return num(material.opacityNode);
};

test('a dust devil is dust down to the ground, not a stack of plates, from whatever height it is seen', () => {
    const funnel = devil();
    for (const eye of [1.8, 24, 70]) {
        // up its lower third, through the middle of the column: as drawn, and with twelve times as many looks
        let most = 0, shown = 0; const line = Array.from({length:30}, (_, i) => .4 + i * .27);
        for (const up of line) { const it = cover(funnel, eye, .2, up), fine = cover(funnel, eye, .2, up, 520); most = Math.max(most, Math.abs(it - fine)); shown += fine / line.length; }
        assert.ok(shown > .4, `${eye} m: there is something to see (${shown.toFixed(2)})`);
        assert.ok(most < .04, `${eye} m: ${most.toFixed(3)} of a pixel depends on where its looks fall`);
    }
});
test('it is thickest and widest frayed where it lifts the dust, and thins out above', () => {
    const funnel = devil(), row = up => { let sum = 0; for (let x = -11; x <= 11; x += .5) sum += cover(funnel, 1.8, x, up) * .5; return sum; };
    const foot = row(.5), waist = row(6), top = row(30);
    assert.ok(foot > waist * 1.3 && waist > top * 1.3, `${foot.toFixed(1)} m of dust at its foot, ${waist.toFixed(1)} above it, ${top.toFixed(1)} at the top`);
    assert.ok(Math.max(cover(funnel, 1.8, 4.6, .4), cover(funnel, 1.8, -4.6, .4)) > .05 && cover(funnel, 1.8, 4.6, 6) < .02, 'the skirt reaches beyond the column');
});

// The keeper, with a pass that draws nothing.
const keeper = (options = {}) => {
    const uniforms = makeFunnelUniforms({uniform:value => ({value}), Vector2:Numbers.Vector2, Vector3:Numbers.Vector3, Vector4:Numbers.Vector4}), camera = new Numbers.PerspectiveCamera(62, 16 / 9); camera.position.set(0, 1.8, 0); camera.updateMatrixWorld(true);
    const devils = makeDustDevils(Numbers, {pass:{uniforms, mesh:{visible:false}, place:() => true}, ...options}), still = {x:.4, z:.1};
    return {devils, uniforms, camera, run(seconds, lacks = null, each = () => {}) { for (let i = 0; i < seconds * 20; i++) { devils.update(.05, camera, still, lacks); each(i / 20); } }};
};
test('it stands on the land, level or sloping: nothing of it shows over the ground in front of it', () => {
    for (const tilt of [[0, 0], [.12, -.1]]) {
        const funnel = devil(), f = funnel.uniforms; f.foot.value.set(0, 0, -16); f.tilt.value.set(...tilt); const land = (x, z) => tilt[0] * x + tilt[1] * (z + 16), eye = land(0, 0) + 1.8;
        /** what hides the ground at a place */
        const over = (x, z) => { screen.eye.d = [0, eye, 0]; const d = [x, land(x, z) - eye, z], l = Math.hypot(...d); looking = new Vec(d.map(v => v / l)); const {material} = makeDustPass(T, {sky, funnel}); return num(material.opacityNode); };
        let before = 0; for (let x = -6; x <= 6; x += 1.5) before = Math.max(before, over(x, -6.4), over(x, -7.6)); const foot = Math.max(...[-2, -1, 0, 1, 2].map(x => over(x, -15)));
        assert.ok(before < .06, `${before.toFixed(2)} of the ground ten metres before it is hidden`); assert.ok(foot > .5, `its foot is there: ${foot.toFixed(2)}`);
    }
});
test('the dust of a tornado follows the land as well: on a hillside it reaches down the slope and does not end in a flat line in front of it', () => {
    const f = makeFunnelUniforms(T), funnel = makeFunnel(T, {f, billows:T.texture3D(billows), detail:T.texture3D(detail)}); f.foot.value.set(0, 40, 0); f.dust.value = 1; f.lean.value.set(60, 20);
    /** mean dust a few metres above the land, a hundred metres from the foot on the side where a slope falls away */
    const above = (x, tilt) => { f.tilt.value.set(...tilt); let sum = 0, n = 0; for (let z = -60; z <= 60; z += 12) for (const up of [3, 9, 18]) { sum += num(funnel.debris(new Vec([x, 40 + tilt[0] * x + tilt[1] * z + up, z]), .001).x); n++; } return sum / n; };
    const level = above(-85, [0, 0]), down = above(-85, [.35, -.1]), up = above(85, [.35, -.1]), other = above(85, [0, 0]);
    assert.ok(level > 1e-3 && other > 1e-3, 'there is dust on level land'); assert.ok(Math.abs(down / level - 1) < .35, `${(down / level).toFixed(2)} of it down the slope`); assert.ok(Math.abs(up / other - 1) < .35, `${(up / other).toFixed(2)} of it up the slope`);
    f.tilt.value.set(.35, -.1); const eye = new Vec([-300, 0, 0]), way = new Vec([Math.cos(.05), -Math.sin(.05), 0]), far = num(funnel.toLand(eye, way)); assert.ok(Math.abs(40 + .35 * (-300 + Math.cos(.05) * far) + Math.sin(.05) * far) < .01, 'its rays end on that slope');
});
test('nobody gets a dust devil unasked, and whoever asks sees one within five seconds', () => {
    const {devils, uniforms, camera, run} = keeper(); let seen = false; run(300, null, () => { seen ||= devils.active; });
    assert.equal(devils.enabled, false); assert.equal(seen, false, 'the switch is off at first');
    devils.enabled = true; run(5); assert.ok(devils.active && uniforms.dust.value > .5, `${uniforms.dust.value}`);
    const {x, z} = devils.position, turned = Math.abs(Math.atan2(x, -z)); assert.ok(turned < Math.atan(Math.tan(31 * Math.PI / 180) * camera.aspect), `it stands ${(turned * 57.3).toFixed(0)} degrees beside the way he looks`);
});
test('turned off while one stands, it falls apart as it always does, without a cut', () => {
    const {devils, uniforms, run} = keeper(); devils.enabled = true; run(9); assert.ok(uniforms.dust.value > .99); devils.enabled = false;
    let last = uniforms.dust.value, jump = 0, gone = 0; run(12, null, t => { jump = Math.max(jump, Math.abs(uniforms.dust.value - last)); last = uniforms.dust.value; if (devils.active) gone = t; });
    assert.ok(jump < .03, `${jump} in a twentieth of a second`); assert.ok(gone > 5 && gone < 9, `gone after ${gone} s`); run(200, null, () => assert.equal(devils.active, false));
});
test('it says what the day lacks, and rises as soon as nothing does', () => {
    const {devils, run} = keeper(); devils.enabled = true; run(30, 'sun'); assert.equal(devils.active, false); assert.equal(devils.missing, 'sun'); run(5); assert.equal(devils.missing, null); assert.ok(devils.active);
});
test('none rises behind a hill or among buildings, and none walks into a wall', () => {
    const wall = z => z > -70, hill = keeper({groundAt:(x, z) => x > 6 && z < -20 && z > -40 ? 30 : 0, clearAt:(x, z) => wall(z) || x < 0});
    for (let n = 0; n < 12; n++) { hill.devils.spawn(hill.camera); const {x, z} = hill.devils.position; assert.ok(wall(z) || x < 0, `${x.toFixed(0)} ${z.toFixed(0)}: built ground`); assert.ok(!(x > 6 * z / -40 * 1.6 && z < -40), `${x.toFixed(0)} ${z.toFixed(0)}: behind the hill`); }
    const free = (x, z) => Math.hypot(x, z + 60) < 40, yard = keeper({clearAt:free}); yard.devils.enabled = true; let out = 0; yard.run(240, null, () => { const at = yard.devils.position; if (at && !free(at.x, at.z)) out++; }); assert.equal(out, 0);
});

// The sample scene's panel, without a browser: the piece of the page that reads the box and says what is missing.
test('in the middle of a town, or on a steep hillside, none rises at all', () => {
    for (const land of [{clearAt:(x, z) => Math.hypot(x, z) > 150, groundAt:() => 0}, {groundAt:(x, z) => z * .5}]) {
        const {devils, run} = keeper(land); devils.enabled = true; run(120, null, () => assert.equal(devils.active, false));
    }
});
test('the box in the panel is the switch, survives a new weather, and says in words what the day lacks', async () => {
    const {readFileSync} = await import('node:fs'), page = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n'), html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const from = page.indexOf('const DEVILS_LACK'), code = page.slice(from, page.indexOf('\n}\n', from) + 2); assert.ok(from > 0 && code.includes('function keepDustDevils'));
    assert.match(html, /<input id="dust-devils" type="checkbox"(?![^>]*checked)/, 'the box is there and empty'); assert.match(html, /id="dust-devils-status"[^>]*hidden/); assert.match(page, /launchSettings\.get\('dust-devils'\)/);
    assert.ok(page.indexOf('keepDustDevils();') > page.indexOf('async function tick('), 'the page looks at the box in every frame');
    const box = {checked:false}, says = {textContent:'', hidden:true}, scene = {_weather:null}, ids = {'dust-devils':box, 'dust-devils-status':says};
    const keep = new Function('document', 'globalThis', `${code}\nreturn keepDustDevils;`)({getElementById:id => ids[id]}, scene);
    keep(); const first = keeper(), second = keeper(); scene._weather = {system:{dustDevils:first.devils}}; keep(); assert.equal(first.devils.enabled, false); assert.equal(says.hidden, true);
    box.checked = true; keep(); assert.equal(first.devils.enabled, true); assert.equal(says.hidden, false); assert.match(says.textContent, /way/); first.run(5); keep(); assert.match(says.textContent, /out there/);
    scene._weather.system.dustDevils = second.devils; keep(); assert.equal(second.devils.enabled, true, 'another sky or quality builds a new weather: the switch stays on');
    const words = new Set(); for (const lacks of ['sun', 'snow', 'dry', 'calm', 'clear']) { second.run(.1, lacks); keep(); words.add(says.textContent); assert.ok(says.textContent.length > 8 && says.textContent.length < 40, says.textContent); } assert.equal(words.size, 5);
    box.checked = false; keep(); assert.equal(second.devils.enabled, false); assert.equal(says.hidden, true); scene._weather = null; keep();
});

test('whoever has to cast a ray for the height of the land is asked twice a frame at most, and the slope is right all the same', async () => {
    const {makeWorld} = await import('./fixtures/real-shaders.mjs'), land = (x, z) => 6 * Math.sin(x / 90) + 5 * Math.cos(z / 70), log = console.log; console.log = () => {}; let asked = 0;
    const w = await makeWorld('earth'); w.weather.dispose(); const weather = await globalThis.makeWeatherSystem({scene:w.scene, sky:w.sky, opts:{rainCount:20, splashCount:2, strikeHeightAt:(x, z) => { asked++; return land(x, z); }}}); console.log = log; let t = 2; const step = dt => { t += dt; w.sky.update(t, w.camera); weather.update(t, w.camera); };
    weather.setWeather('tornado', 1); step(.1); weather.tornado.clear(); weather.tornado.spawn({x:400, z:-700, radius:30, heading:1, speed:9, age:60}); for (let i = 0; i < 40; i++) step(1 / 30);
    asked = 0; for (let i = 0; i < 90; i++) step(1 / 30); assert.ok(asked <= 180, `${(asked / 90).toFixed(1)} questions a frame`);
    const f = w.sky.cloudVolume.funnel.uniforms, {x, z} = weather.tornado.position ?? f.foot.value, reach = Math.max(30, f.dustRadius.value * .8), slope = [(land(x + reach, z) - land(x - reach, z)) / 2 / reach, (land(x, z + reach) - land(x, z - reach)) / 2 / reach];
    assert.ok(Math.hypot(f.tilt.value.x - slope[0], f.tilt.value.y - slope[1]) < .02, `it leans ${f.tilt.value.x.toFixed(3)} ${f.tilt.value.y.toFixed(3)}, the land ${slope.map(v => v.toFixed(3))}`); weather.dispose(); w.sky.dispose();
});
