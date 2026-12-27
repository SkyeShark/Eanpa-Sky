// Shader code of the engine, run on plain numbers: every node is computed the moment it is made. So a test can
// ask the very functions that become a shader, one place or one ray at a time, and needs no graphics card.
//
//   import {T, Vec, pictures} from './fixtures/shader-numbers.mjs';
//   const field = makeRainSurfaceField(T, scene, {}), {d} = field.snowAt(new Vec([x, y, z]), new Vec([0, 1, 0]));
//   pictures.set(texture, (u, v) => [r, g, b, a]);        // what a texture shows that a pass would have drawn
import * as WebGPU from '../../vendor/three/three.webgpu.js';

const val = (x) => typeof x === 'number' ? x : typeof x === 'boolean' ? (x ? 1 : 0) : +x.v;
const isVec = (x) => typeof x === 'object' && x !== null && x.d !== undefined;

const F2 = {
    add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b, div: (a, b) => a / b,
    max: (a, b) => Math.max(a, b), min: (a, b) => Math.min(a, b), pow: (a, b) => Math.pow(a, b), mod: (a, b) => a - b * Math.floor(a / b),
};
const F1 = {
    negate: (a) => -a, oneMinus: (a) => 1 - a, abs: Math.abs, exp: Math.exp, log: Math.log, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, floor: Math.floor, ceil: Math.ceil, round: Math.round, fract: (a) => a - Math.floor(a), sign: Math.sign, reciprocal: (a) => 1 / a,
};
const op2 = (f, a, b) => {
    if (isVec(a)) { const p = a.d; if (isVec(b)) { const q = b.d, n = Math.min(p.length, q.length), out = new Array(n); for (let i = 0; i < n; i++) out[i] = f(p[i], q[i]); return new Vec(out); } const s = val(b); return new Vec(p.map((v) => f(v, s))); }
    if (isVec(b)) { const s = val(a); return new Vec(b.d.map((v) => f(s, v))); }
    return new Num(f(val(a), val(b)));
};
const op1 = (f, a) => isVec(a) ? new Vec(a.d.map(f)) : new Num(f(val(a)));

class Any {
    toVar() { return isVec(this) ? new Vec(this.d.slice()) : this instanceof Bool ? new Bool(this.v) : new Num(this.v); }
    toConst() { return this.toVar(); }
    setGroup() { return this; }
    level() { return this; }
    context() { return this; }
    setLayout() { return this; }
    clamp(a = 0, b = 1) { return clamp(this, a, b); }
    select(a, b) { return val(this) ? wrap(a) : wrap(b); }
}
export class Num extends Any {
    constructor(v) { super(); this.v = v; }
    add(b) { return typeof b === 'number' ? new Num(this.v + b) : b.d ? op2(F2.add, this, b) : new Num(this.v + b.v); }
    sub(b) { return typeof b === 'number' ? new Num(this.v - b) : b.d ? op2(F2.sub, this, b) : new Num(this.v - b.v); }
    mul(b) { return typeof b === 'number' ? new Num(this.v * b) : b.d ? op2(F2.mul, this, b) : new Num(this.v * b.v); }
    div(b) { return typeof b === 'number' ? new Num(this.v / b) : b.d ? op2(F2.div, this, b) : new Num(this.v / b.v); }
    max(b) { return new Num(Math.max(this.v, val(b))); }
    min(b) { return new Num(Math.min(this.v, val(b))); }
    pow(b) { return new Num(Math.pow(this.v, val(b))); }
    negate() { return new Num(-this.v); }
    oneMinus() { return new Num(1 - this.v); }
    lessThan(b) { return new Bool(this.v < val(b)); }
    lessThanEqual(b) { return new Bool(this.v <= val(b)); }
    greaterThan(b) { return new Bool(this.v > val(b)); }
    greaterThanEqual(b) { return new Bool(this.v >= val(b)); }
    equal(b) { return new Bool(this.v === val(b)); }
    notEqual(b) { return new Bool(this.v !== val(b)); }
    assign(b) { this.v = val(b); return this; }
    addAssign(b) { this.v += val(b); return this; }
    subAssign(b) { this.v -= val(b); return this; }
    mulAssign(b) { this.v *= val(b); return this; }
    divAssign(b) { this.v /= val(b); return this; }
}
for (const [name, f] of Object.entries(F1)) if (!Num.prototype[name]) Num.prototype[name] = function () { return new Num(f(this.v)); };
Num.prototype.mod = function (b) { return op2(F2.mod, this, b); };

export class Bool extends Any {
    constructor(v) { super(); this.v = v; }
    and(b) { return new Bool(!!(this.v && b.v)); }
    or(b) { return new Bool(!!(this.v || b.v)); }
    not() { return new Bool(!this.v); }
}
export class Vec extends Any {
    constructor(d) { super(); this.d = d; }
    length() { let s = 0; for (const v of this.d) s += v * v; return new Num(Math.sqrt(s)); }
    normalize() { const l = this.length().v; return new Vec(this.d.map((v) => v / l)); }
    dot(b) { return dot(this, b); }
    distanceTo(b) { return this.sub(b).length(); }
    assign(b) { if (isVec(b)) { const q = b.d; for (let i = 0; i < this.d.length; i++) this.d[i] = q[i]; } else { const s = val(b); for (let i = 0; i < this.d.length; i++) this.d[i] = s; } return this; }
}
for (const [name, f] of Object.entries(F2)) {
    Vec.prototype[name] = function (b) { return op2(f, this, b); };
    if (name.length === 3) Vec.prototype[name + 'Assign'] = function (b) { return this.assign(op2(f, this, b)); };
}
for (const [name, f] of Object.entries(F1)) Vec.prototype[name] = function () { return op1(f, this); };
for (const set of ['xyzw', 'rgba']) {
    [...set].forEach((c, i) => Object.defineProperty(Vec.prototype, c, { get() { return new Part(this, i); }, configurable: true }));
    const pairs = [];
    for (const a of set) for (const b of set) if (a !== b) { pairs.push(a + b); for (const c of set) if (c !== a && c !== b) pairs.push(a + b + c); }
    pairs.push(set);
    for (const name of pairs) { const at = [...name].map((c) => set.indexOf(c)); Object.defineProperty(Vec.prototype, name, { get() { return new Parts(this, at); }, configurable: true }); }
}

/** a part of a vector: what is written to it goes into the vector */
class Part extends Num {
    constructor(of, i) { super(of.d[i]); this.of = of; this.i = i; }
    assign(b) { this.of.d[this.i] = this.v = val(b); return this; }
}
for (const name of ['add', 'sub', 'mul', 'div']) Part.prototype[name + 'Assign'] = function (b) { return this.assign(this[name](b)); };
class Parts extends Vec {
    constructor(of, at) { super(at.map((i) => of.d[i])); this.of = of; this.at = at; }
    assign(b) { super.assign(b); this.at.forEach((i, k) => { this.of.d[i] = this.d[k]; }); return this; }
}

const wrap = (x) => x instanceof Any ? x : typeof x === 'boolean' ? new Bool(x) : new Num(x);
/** a uniform: .value as in the engine */
class UNum extends Num { get value() { return this.v; } set value(x) { this.v = x; } }
class UVec extends Vec {
    constructor(value) { super(null); this.value = value; }
    get d() { const v = this.value; return v.isColor ? [v.r, v.g, v.b] : v.isMatrix4 || v.isMatrix3 ? v.elements : v.isVector4 ? [v.x, v.y, v.z, v.w] : v.isVector3 ? [v.x, v.y, v.z] : [v.x, v.y]; }
    set d(_) { }
    mul(b) {
        if (this.value.isMatrix3) { const m = this.value.elements, [x, y, z] = b.d; return new Vec([0, 1, 2].map((r) => m[r] * x + m[r + 3] * y + m[r + 6] * z)); }
        if (!this.value.isMatrix4) return op2(F2.mul, this, b);
        const m = this.value.elements, [x, y, z, w] = b.d;
        return new Vec([0, 1, 2, 3].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12] * w));
    }
}
export const uniform = (value) => typeof value === 'number' ? new UNum(value) : new UVec(value);
const uniformArray = (array) => ({ array, element: (i) => { const v = array[Math.trunc(val(i))]; return typeof v === 'number' ? new Num(v) : new Vec(v.toArray()); }, setGroup() { return this; } });

const vec = (n) => (...args) => {
    if (args.length === 0) return new Vec(new Array(n).fill(0));
    if (args.length === 1 && !isVec(args[0])) return new Vec(new Array(n).fill(val(args[0])));
    const d = [];
    for (const a of args) if (isVec(a)) d.push(...a.d); else d.push(val(a));
    return new Vec(d.slice(0, n));
};
const float = (x) => new Num(val(x));
const clamp = (x, a = 0, b = 1) => op2(F2.min, op2(F2.max, x, a), b);
const dot = (a, b) => { const p = a.d, q = b.d; let s = 0; for (let i = 0; i < p.length; i++) s += p[i] * q[i]; return new Num(s); };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const smoothstep = (a, b, x) => {
    if (isVec(x) || isVec(a) || isVec(b)) { const n = (isVec(x) ? x : isVec(a) ? a : b).d.length, at = (q, i) => isVec(q) ? q.d[i] : val(q); return new Vec(Array.from({ length: n }, (_, i) => smooth(at(a, i), at(b, i), at(x, i)))); }
    return new Num(smooth(val(a), val(b), val(x)));
};
const mix = (a, b, t) => {
    if (isVec(a) || isVec(b) || isVec(t)) { const n = Math.max(...[a, b, t].map((q) => isVec(q) ? q.d.length : 0)), at = (q, i) => isVec(q) ? q.d[i] : val(q); return new Vec(Array.from({ length: n }, (_, i) => at(a, i) + (at(b, i) - at(a, i)) * at(t, i))); }
    const p = val(a); return new Num(p + (val(b) - p) * val(t));
};

const DONE = { ElseIf() { return DONE; }, Else() { return DONE; } };
const If = (c, f) => { if (val(c)) { f(); return DONE; } return OPEN; };
const OPEN = { ElseIf(c, f) { return If(c, f); }, Else(f) { f(); return DONE; } };
const BREAK = { leave: true };
const Break = () => { throw BREAK; };
export const count = { loops: 0 };
const Loop = ({ start = 0, end, name = 'i' }, body) => {
    const from = val(start), to = val(end);
    for (let i = from; i < to; i++) { try { body({ [name]: new Num(i) }); } catch (e) { if (e === BREAK) break; throw e; } }
};
const Fn = (f) => { const call = (...args) => f(args); call.setLayout = () => call; return call; };

// ---- textures
const numbers = new WeakMap();
const readable = (tex) => {
    let got = numbers.get(tex);
    if (got) return got;
    const im = tex.image, data = im?.data;
    if (!data || tex.isRenderTargetTexture) got = { empty: true };
    else {
        const half = tex.type === WebGPU.HalfFloatType, bytes = tex.type === WebGPU.UnsignedByteType, w = im.width, h = im.height, z = im.depth ?? 1, n = Math.round(data.length / (w * h * z));
        got = { data: half ? Float32Array.from(data, WebGPU.DataUtils.fromHalfFloat) : data, scale: bytes ? 1 / 255 : 1, w, h, z, n,
            rs: tex.wrapS === WebGPU.RepeatWrapping, rt: tex.wrapT === WebGPU.RepeatWrapping, rr: tex.wrapR === WebGPU.RepeatWrapping };
    }
    numbers.set(tex, got);
    return got;
};
const place = (i, n, repeat) => repeat ? ((i % n) + n) % n : i < 0 ? 0 : i >= n ? n - 1 : i;
export const looks = { n: 0 };
const look = (tex, at) => {
    const t = readable(tex); looks.n++;
    if (t.empty) return new Vec([0, 0, 0, 0]);
    const { data, scale, w, h, z, n } = t, d = at.d, x = d[0] * w - 0.5, y = d[1] * h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const xs = [place(x0, w, t.rs), place(x0 + 1, w, t.rs)], ys = [place(y0, h, t.rt), place(y0 + 1, h, t.rt)], out = [0, 0, 0, 1];
    if (z === 1 && !tex.isData3DTexture) {
        for (let c = 0; c < n; c++) out[c] = ((data[(ys[0] * w + xs[0]) * n + c] * (1 - fx) + data[(ys[0] * w + xs[1]) * n + c] * fx) * (1 - fy) + (data[(ys[1] * w + xs[0]) * n + c] * (1 - fx) + data[(ys[1] * w + xs[1]) * n + c] * fx) * fy) * scale;
        return new Vec(out);
    }
    const q = d[2] * z - 0.5, z0 = Math.floor(q), fz = q - z0, zs = [place(z0, z, t.rr), place(z0 + 1, z, t.rr)];
    for (let c = 0; c < n; c++) {
        let sum = 0;
        for (let k = 0; k < 2; k++) { const layer = zs[k] * h; const wz = k ? fz : 1 - fz;
            for (let j = 0; j < 2; j++) { const row = (layer + ys[j]) * w, wy = (j ? fy : 1 - fy) * wz; sum += (data[(row + xs[0]) * n + c] * (1 - fx) + data[(row + xs[1]) * n + c] * fx) * wy; } }
        out[c] = sum * scale;
    }
    return new Vec(out);
};
/** What a texture shows, as a function of u and v, where only a pass could have drawn it. */
export const pictures = new WeakMap();
class Tex {
    constructor(value) { this.value = value; this.updateMatrix = false; }
    sample(at) { const shows = pictures.get(this.value); return shows ? new Vec(shows(...at.d)) : look(this.value, at); }
    level() { return this; }
    setGroup() { return this; }
}
const texture = (value) => new Tex(value);

export const screen = { uv: new Vec([0.5, 0.5]), size: new Vec([960, 540]), eye: new Vec([0, 2, 0]), at: new Vec([0, 0, 0]) };
const getViewPosition = (uv, depth, inverse) => { const [x, y] = uv.d, clip = new Vec([x * 2 - 1, (1 - y) * 2 - 1, val(depth), 1]), v = inverse.mul(clip).d; return new Vec([v[0] / v[3], v[1] / v[3], v[2] / v[3]]); };

const f1 = Object.fromEntries(Object.entries(F1).map(([k, f]) => [k, (a) => op1(f, a)]));
export const T = {
    ...WebGPU, ...WebGPU.TSL, ...f1,
    uniform, uniformArray, float, int: (x) => new Num(Math.trunc(val(x))), uint: (x) => new Num(Math.trunc(val(x))), vec2: vec(2), vec3: vec(3), vec4: vec(4), Fn, If, Loop, Break,
    add: (a, b) => op2(F2.add, a, b), sub: (a, b) => op2(F2.sub, a, b), mul: (a, b) => op2(F2.mul, a, b), div: (a, b) => op2(F2.div, a, b), mod: (a, b) => op2(F2.mod, a, b),
    max: (a, b) => op2(F2.max, a, b), min: (a, b) => op2(F2.min, a, b), pow: (a, b) => op2(F2.pow, a, b), clamp, smoothstep, mix, dot,
    length: (a) => a.length(), normalize: (a) => a.normalize(), distance: (a, b) => a.sub(b).length(),
    cross: (a, b) => { const [x, y, z] = a.d, [p, q, r] = b.d; return new Vec([y * r - z * q, z * p - x * r, x * q - y * p]); },
    reflect: (a, n) => a.sub(n.mul(dot(a, n).mul(2))),
    atan: (y, x) => x === undefined ? op1(Math.atan, y) : op2(Math.atan2, y, x), atan2: (y, x) => op2(Math.atan2, y, x),
    step: (edge, x) => op2((e, v) => v >= e ? 1 : 0, edge, x), select: (c, a, b) => val(c) ? wrap(a) : wrap(b),
    texture, texture3D: texture, uv: () => screen.uv, screenUV: screen.uv, screenSize: screen.size, screenCoordinate: new Vec([480, 270]), cameraPosition: screen.eye, positionWorld: screen.at,
    getViewPosition, context: () => ({}), fog: (c, a) => ({ c, a }), property: () => new Num(0), outputStruct: (...a) => a,
    frameGroup: { name: 'frame' }, renderGroup: { name: 'render' }, sharedUniformGroup: () => ({}),
};
export const num = val;
