import test from 'node:test';
import assert from 'node:assert/strict';
import {funnelShape} from '../engine/funnel.js';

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
const f = {foot: {xz: new P(0, 0)}, lean: new P(220, 60), sway: new P(0, 0), rGround: new N(16), rTop: new N(78), height: new N(700), handover: new N(110), tip: new N(0)};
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
