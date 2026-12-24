import test from 'node:test';
import assert from 'node:assert/strict';
import {funnelShape, makeFunnelUniforms} from '../engine/funnel.js';
import {makeTornadoKeeper} from '../engine/vortex_keeper.js';

// The funnel's shape, run on plain numbers instead of in a shader.
const v = x => x instanceof N ? x.n : x;
class N {
    constructor(n) { this.n = n; } toVar() { return this; }
    add(o) { return new N(this.n + v(o)); } sub(o) { return new N(this.n - v(o)); } mul(o) { return new N(this.n * v(o)); }
}
class P {
    constructor(x, y) { this.x = x; this.y = y; }
    add(o) { return new P(this.x + o.x, this.y + o.y); } mul(o) { return new P(this.x * v(o), this.y * v(o)); }
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const T = {pow: (a, b) => new N(v(a) ** v(b)), max: (a, b) => new N(Math.max(v(a), v(b))), sin: a => new N(Math.sin(v(a))),
    clamp: (x, a, b) => new N(Math.min(v(b), Math.max(v(a), v(x)))), mix: (a, b, k) => new N(v(a) + (v(b) - v(a)) * v(k)), smoothstep: (a, b, x) => new N(smooth(v(a), v(b), v(x)))};
const f = {foot: {xz: new P(0, 0)}, lean: new P(220, 60), sway: new P(0, 0), bend: new P(0, 0), hook: new N(1.35), curve: new N(1.45), rGround: new N(16), rTop: new N(78), height: new N(700), handover: new N(110), tip: new N(-1)};
const shape = funnelShape(T, f);

test('the two passes together give the undivided funnel, whatever ray looks through it', () => {
    // optical depth along rising rays, once whole and once split by share()
    for (const elevation of [2, 8, 20, 35, 60]) for (const offset of [-60, 0, 45]) {
        const e = elevation * Math.PI / 180; let whole = 0, below = 0, above = 0, lastBelow = -1, firstAbove = Infinity;
        for (let t = 0; t < 4000; t += 2) {
            const y = 2 + Math.sin(e) * t, h = y / 700; if (h > 1.6) break;
            const axis = shape.axis(new N(h)), r = Math.hypot(-1100 + Math.cos(e) * t - axis.x, offset - axis.y);
            const density = smooth(0, 30, v(shape.radius(new N(h))) - r) * .03 * 2, s = v(shape.share(new N(y)));
            whole += density; below += density * (1 - s); above += density * s;
            if (density * (1 - s) > 0) lastBelow = y; if (density * s > 0) firstAbove = Math.min(firstAbove, y);
        }
        assert.ok(Math.abs(Math.exp(-whole) - Math.exp(-below) * Math.exp(-above)) < 1e-9);
        if (lastBelow > 0 && firstAbove < Infinity) assert.ok(lastBelow <= 700 && firstAbove >= 700 - 110, 'they only overlap inside the handover');
    }
});
test('no jump anywhere: share, radius and axis change gently from ground to cloud', () => {
    for (let y = 0; y < 1100; y++) {
        const a = new N(y / 700), b = new N((y + 1) / 700);
        assert.ok(Math.abs(v(shape.share(new N(y))) - v(shape.share(new N(y + 1)))) < .02);
        const grow = v(shape.radius(b)) - v(shape.radius(a)); assert.ok(grow >= 0 && grow < .3, `radius grows ${grow} m in one metre at ${y} m`);
        const p = shape.axis(a), q = shape.axis(b); assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < .8);
    }
});
test('it is slim: a tenth as wide at the ground as it is long, and no trumpet at the top', () => {
    const width = h => 2 * v(shape.radius(new N(h)));
    assert.ok(width(0) / 700 < .06); assert.ok(width(1) / 700 < .25); assert.ok(width(1) / width(.8) < 1.4);
});

// The keeper with a sky of its own: what becomes of each kind of tornado.
const V = class { constructor(x = 0, y = 0, z = 0, w = 0) { this.set(x, y, z, w); } set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; } length() { return Math.hypot(this.x, this.y); } };
const grow = (kind, {unit = 1, base = 820, sun = [0.8, 0.6, 0], heading = 0, age = 90} = {}) => {
    const u = makeFunnelUniforms({uniform: value => ({value}), Vector2: V, Vector3: V, Vector4: V});
    const pass = {uniforms: u, mesh: {visible: false}, place: () => true}, sky = {cloudUnit: unit, cloudBaseAt: () => base, uniforms: {finalMul: {value: .26}, cloudLightDir: {value: {x: sun[0], y: sun[1], z: sun[2]}}}};
    const keeper = makeTornadoKeeper({Vector3: V}, {pass, sky});
    keeper.spawn({x: 300, z: -900, radius: 20, heading, kind, age}); keeper.update(0, null, 1);
    return {u, keeper, width: h => 2 * v(funnelShape(T, {...u, foot: {xz: new P(300, -900)}, lean: new P(u.lean.value.x, u.lean.value.y), sway: new P(0, 0), bend: new P(0, 0),
        rGround: new N(u.rGround.value), rTop: new N(u.rTop.value), curve: new N(u.curve.value), hook: new N(u.hook.value), tip: new N(u.tip.value), height: new N(u.height.value), handover: new N(u.handover.value)}).radius(new N(h)))};
};
test('a rope is slender, a wedge is as wide as it is high, and the others lie between', () => {
    const share = kind => { const it = grow(kind); return it.width(1) / it.u.height.value; };
    assert.ok(share('rope') < .14, `rope ${share('rope')}`); assert.ok(share('wedge') > .6, `wedge ${share('wedge')}`);
    for (const kind of ['trunk', 'pipe', 'cone']) assert.ok(share(kind) > share('rope') && share(kind) < share('wedge'), `${kind} ${share(kind)}`);
});
test('its storm ends sooner on the open side, and a low sun on that side lights the funnel', () => {
    for (const unit of [1, .45]) {
        const {u} = grow('trunk', {unit, base: 820 * unit}), s = u.storm.value, side = u.side.value;
        const rim = way => { const x = 300 - s.x, z = -900 - s.y, b = (x * side.x + z * side.y) * way; return (-b + Math.sqrt(b * b - x * x - z * z + (s.z * unit) ** 2)) / unit; };
        assert.ok(rim(1) < 3000 && rim(-1) > 6000, `${rim(1)} m on the open side, ${rim(-1)} m on the other`);
        assert.equal(s.w, 1);
    }
    // the viewer (at 0, 0) stands under the storm; its open side lies beyond the tornado, whatever way that moves
    const x = 300 / Math.hypot(300, 900), z = -900 / Math.hypot(300, 900), u = grow('trunk').u, side = u.side.value, slot = u.slot.value;
    assert.ok(side.x * x + side.y * z > .95, `${side.x} ${side.y}`);
    // the clear slot runs out on one side of the view, the rain falls on the other
    const across = (way) => way.x * -z + way.y * x, rain = u.core.value;
    assert.ok(Math.abs(across(slot)) > .3 && across(slot) * across({x: rain.x - 300, y: rain.y + 900}) < 0, `${across(slot)}`);
    assert.ok(grow('trunk', {sun: [x, .1, z]}).u.sunlit.value > 400); assert.ok(grow('trunk', {sun: [-x, .1, -z]}).u.sunlit.value < 260); assert.ok(grow('trunk', {sun: [x * .6, .8, z * .6]}).u.sunlit.value < 0);
});
