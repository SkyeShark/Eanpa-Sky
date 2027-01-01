// Shader text (WGSL as three writes it) turned into JavaScript that runs at nearly full speed: every vector becomes plain numbers.
//
//   const program = translate(text, { channels: { nodeUniform1: 1 } });
//   program.bind({ 'render.nodeUniform0': [768, 768] }, { nodeUniform1: { d: Float32Array, w, h, c, linear } });
//   program.main(...numbers of its inputs);      // the results stand in program.out, program.gone says whether a pixel was thrown away
//
// shader-numbers.mjs runs the engine's functions as they are written; this runs what the graphics card gets, over whole pictures
// (real-passes.mjs drives it). It knows what the engine's passes use, not all of the language, and says so where it does not.
import v8 from 'node:v8';
v8.setFlagsFromString('--max-optimized-bytecode-size=20000000'); v8.setFlagsFromString('--max-inlined-bytecode-size-cumulative=4000');

const TOKEN = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(0x[0-9a-fA-F]+[ui]?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[uifh]?)|([A-Za-z_]\w*)|(<<=|>>=|->|\+\+|--|&&|\|\||<=|>=|==|!=|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|[-+*/%<>=!&|^~(){}\[\];:,.@])/y;
const tokens = (text) => {
    const out = []; TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.length) {
        const at = TOKEN.lastIndex, m = TOKEN.exec(text); if (!m) throw new Error('cannot read: ' + text.slice(at, at + 60));
        if (m[1] !== undefined) out.push({ k: 'n', v: m[1] }); else if (m[2] !== undefined) out.push({ k: 'i', v: m[2] }); else if (m[3] !== undefined) out.push({ k: 'o', v: m[3] });
    }
    out.push({ k: 'e', v: '' }); return out;
};

class Parser {
    constructor(text) { this.t = tokens(text); this.p = 0; }
    get v() { return this.t[this.p].v; }
    is(v) { return this.t[this.p].v === v && this.t[this.p].k !== 'n'; }
    take(v) { if (this.t[this.p].v !== v) throw new Error(`wanted ${v}, found ${this.t.slice(this.p, this.p + 8).map((t) => t.v).join(' ')}`); return this.t[this.p++].v; }
    if(v) { if (this.is(v)) { this.p++; return true; } return false; }
    name() { return this.t[this.p++].v; }
    // `>>` closes two
    close() { const t = this.t[this.p]; if (t.v === '>') this.p++; else if (t.v === '>>') t.v = '>'; else if (t.v === '>=') t.v = '='; else throw new Error('wanted >, found ' + t.v); }
    type() {
        let n = this.name();
        if (this.is('<')) { this.p++; const parts = [this.t[this.p].k === 'n' ? this.name() : this.type()]; while (this.if(',')) parts.push(this.t[this.p].k === 'n' ? this.name() : this.is('read') ? this.name() : this.type()); this.close(); n += '<' + parts.join(',') + '>'; }
        return n;
    }
    marks() { const out = []; while (this.is('@')) { this.p++; const n = this.name(); let a = ''; if (this.if('(')) { let deep = 1; while (deep) { const t = this.name(); if (t === '(') deep++; if (t === ')') deep--; if (deep) a += t; } } out.push([n, a]); } return out; }
    file() {
        const out = { structs: {}, globals: {}, fns: {} };
        while (this.t[this.p].k !== 'e') {
            const marks = this.marks();
            if (this.if(';')) continue;
            if (this.is('diagnostic') || this.is('enable') || this.is('requires')) { while (!this.if(';')) this.p++; continue; }
            if (this.if('struct')) { const n = this.name(), list = []; this.take('{'); while (!this.if('}')) { this.marks(); const m = this.name(); this.take(':'); list.push([m, this.type()]); this.if(','); } this.if(';'); out.structs[n] = list; continue; }
            if (this.is('var') || this.is('const') || this.is('override')) {
                const kind = this.name(); let space = ''; if (kind === 'var' && this.if('<')) { while (!this.is('>')) space += this.name(); this.close(); }
                const n = this.name(); let type = null, value = null; if (this.if(':')) type = this.type(); if (this.if('=')) value = this.expr(); this.take(';'); out.globals[n] = { type, value, space, kind, marks }; continue;
            }
            if (this.if('fn')) {
                const n = this.name(), args = []; this.take('('); while (!this.if(')')) { const m = this.marks(), a = this.name(); this.take(':'); args.push({ name: a, type: this.type(), marks: m }); this.if(','); }
                let ret = null; if (this.if('->')) { this.marks(); ret = this.type(); } out.fns[n] = { name: n, args, ret, body: this.block(), marks }; continue;
            }
            throw new Error('what is ' + this.t.slice(this.p, this.p + 10).map((t) => t.v).join(' '));
        }
        return out;
    }
    block() { const out = []; this.take('{'); while (!this.if('}')) { const s = this.statement(); if (s) out.push(s); } return out; }
    statement() {
        if (this.if(';')) return null;
        if (this.is('{')) return { s: 'block', body: this.block() };
        if (this.if('if')) { const c = this.expr(), a = this.block(); let b = null; if (this.if('else')) b = this.is('if') ? [this.statement()] : this.block(); return { s: 'if', c, a, b }; }
        if (this.if('for')) { this.take('('); const init = this.is(';') ? null : this.simple(); this.take(';'); const c = this.is(';') ? null : this.expr(); this.take(';'); const step = this.is(')') ? null : this.simple(); this.take(')'); return { s: 'for', init, c, step, body: this.block() }; }
        if (this.if('while')) { const c = this.expr(); return { s: 'for', init: null, c, step: null, body: this.block() }; }
        if (this.if('loop')) return { s: 'for', init: null, c: null, step: null, body: this.block() };
        if (this.if('break')) { this.take(';'); return { s: 'break' }; }
        if (this.if('continue')) { this.take(';'); return { s: 'continue' }; }
        if (this.if('discard')) { this.take(';'); return { s: 'discard' }; }
        if (this.if('return')) { const e = this.is(';') ? null : this.expr(); this.take(';'); return { s: 'return', e }; }
        const s = this.simple(); this.take(';'); return s;
    }
    simple() {
        if (this.is('var') || this.is('let') || this.is('const')) { this.p++; const n = this.name(); let type = null, e = null; if (this.if(':')) type = this.type(); if (this.if('=')) e = this.expr(); return { s: 'var', n, type, e }; }
        const left = this.unary();
        for (const op of ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']) if (this.if(op)) return { s: 'set', left, op: op.slice(0, -1), e: this.expr() };
        if (this.if('++')) return { s: 'set', left, op: '+', e: { e: 'num', v: '1', type: 'one' } };
        if (this.if('--')) return { s: 'set', left, op: '-', e: { e: 'num', v: '1', type: 'one' } };
        return { s: 'do', e: left };
    }
    expr(level = 0) {
        const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
        if (level === LEVELS.length) return this.unary();
        let a = this.expr(level + 1);
        while (this.t[this.p].k === 'o' && LEVELS[level].includes(this.v)) { const op = this.name(); a = { e: 'two', op, a, b: this.expr(level + 1) }; }
        return a;
    }
    unary() { if (this.is('-') || this.is('!') || this.is('~')) { const op = this.name(); return { e: 'one', op, a: this.unary() }; } if (this.if('&')) return this.unary(); if (this.if('*')) return this.unary(); return this.post(); }
    post() {
        let a; const t = this.t[this.p];
        if (this.if('(')) { a = this.expr(); this.take(')'); }
        else if (t.k === 'n') { this.p++; a = { e: 'num', v: t.v }; }
        else {
            let n = this.name();
            if (this.is('<') && /^(vec[234]|mat[234]x[234]|array|bitcast)$/.test(n)) { this.p--; n = this.type(); }
            if (this.if('(')) { const args = []; while (!this.if(')')) { args.push(this.expr()); this.if(','); } a = { e: 'call', n, args }; }
            else a = n === 'true' || n === 'false' ? { e: 'bool', v: n } : { e: 'name', n };
        }
        for (;;) { if (this.if('.')) a = { e: 'dot', a, n: this.name() }; else if (this.if('[')) { a = { e: 'at', a, i: this.expr() }; this.take(']'); } else return a; }
    }
}

const SHORT = { vec2f: 'vec2<f32>', vec3f: 'vec3<f32>', vec4f: 'vec4<f32>', vec2i: 'vec2<i32>', vec2u: 'vec2<u32>', vec3u: 'vec3<u32>', mat4x4f: 'mat4x4<f32>', mat3x3f: 'mat3x3<f32>' };
const inner = (t) => (t.startsWith('vec') || t.startsWith('mat') ? t.slice(5 + (t.startsWith('mat') ? 2 : 0), -1) : t);
const sizeOf = (t) => (t.startsWith('vec') ? +t[3] : t.startsWith('mat') ? +t[3] * +t[5] : 1);
const vecOf = (n, s) => (n === 1 ? s : `vec${n}<${s}>`);
const F1 = { floor: 'Math.floor', ceil: 'Math.ceil', sqrt: 'Math.sqrt', sin: 'Math.sin', cos: 'Math.cos', tan: 'Math.tan', asin: 'Math.asin', acos: 'Math.acos', atan: 'Math.atan', sinh: 'Math.sinh', cosh: 'Math.cosh', tanh: 'Math.tanh', exp: 'Math.exp', log: 'Math.log', log2: 'Math.log2', exp2: 'pow2', trunc: 'Math.trunc', sign: 'Math.sign', round: 'even', abs: 'Math.abs', inverseSqrt: 'rsqrt' };

/** bits 32: every step is rounded as on a card, and a loop without an end is an error. (64 is quicker, and near enough for most things.) */
export function translate(text, { channels = {}, bits = 64 } = {}) {
    const card = bits === 32, fr = card ? (x) => `fr(${x})` : (x) => `(${x})`, sum = (list) => (card ? list.map(fr).reduce((a, b) => fr(`${a}+${b}`)) : `(${list.join('+')})`);
    const file = new Parser(text).file(), { structs, globals, fns } = file;
    let count = 0, code = [], scopes = [], shifted = '', current = null;
    const uniforms = [], textures = new Map(), names = new Map();
    const fresh = () => `t${++count}`, isPlain = (s) => /^-?[\w$.]+$/.test(s) || /^\(-[\w$.]+\)$/.test(s);
    const keep = (s) => { if (isPlain(s)) return s; const t = fresh(); code.push(`const ${t}=${s};`); return t; };
    const look = (n) => { for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(n)) return scopes[i].get(n); return names.get(n); };
    const fields = (type, name) => (structs[type] ? { type, struct: Object.fromEntries(structs[type].map(([m, t]) => [m, fields(SHORT[t] ?? t, `${name}_${m}`)])) } : { type, c: Array.from({ length: sizeOf(type) }, (_, i) => (sizeOf(type) === 1 ? name : `${name}_${i}`)) });
    const flat = (v) => (v.struct ? Object.values(v.struct).flatMap(flat) : v.c);
    const zero = (type) => (inner(type) === 'bool' ? 'false' : '0');
    const lit = (s) => /^-?\(?-?[\d.][\d.e+-]*\)?$/.test(s);
    const maxOf = (a, b) => (lit(b) ? `(${a}>${b}?${a}:${b})` : lit(a) ? `(${b}>${a}?${b}:${a})` : `(${a}>${b}||${b}!==${b}?${a}:${b})`), minOf = (a, b) => (lit(b) ? `(${a}<${b}?${a}:${b})` : lit(a) ? `(${b}<${a}?${b}:${a})` : `(${a}<${b}||${b}!==${b}?${a}:${b})`);
    // numbers without a type take that of the other side
    const same = (a, b) => { if (a.free && !b.free) a = { ...a, type: vecOf(sizeOf(a.type), inner(b.type)) }; if (b.free && !a.free) b = { ...b, type: vecOf(sizeOf(b.type), inner(a.type)) }; return [a, b]; };
    const spread = (v, n) => (v.c.length === n ? v.c : Array(n).fill(v.c[0]));
    const bin = (op, a, b, s) => {
        if (s === 'f32') return fr(`${a}${op}${b}`);
        if (s === 'i32') return op === '*' ? `Math.imul(${a},${b})` : op === '/' ? `((${a}/${b})|0)` : op === '<<' || op === '>>' || '+-&|^%'.includes(op) ? `((${a}${op}${b})|0)` : `(${a}${op}${b})`;
        if (s === 'u32') return op === '*' ? `(Math.imul(${a},${b})>>>0)` : op === '/' ? `((${a}/${b})>>>0)` : op === '>>' ? `(${a}>>>${b})` : `((${a}${op}${b})>>>0)`;
        if (s === 'bool') return `(${a}${op === '&' ? '&&' : op === '|' ? '||' : op}${b})`;
        throw new Error('what is ' + op + ' of ' + s);
    };
    const val = (e) => {
        switch (e.e) {
        case 'num': { const m = /^(.*?)([uifh]?)$/.exec(e.v), hex = e.v.startsWith('0x'), v = hex ? e.v.replace(/[ui]$/, '') : m[1], end = hex ? /[ui]$/.exec(e.v)?.[0] ?? '' : m[2], type = end === 'u' ? 'u32' : end === 'i' ? 'i32' : end ? 'f32' : /[.eE]/.test(v) && !hex ? 'f32' : 'i32'; return { type, c: [card && type === 'f32' ? String(Math.fround(parseFloat(v))) : v.endsWith('.') ? v + '0' : v], free: !end && type === 'i32' }; }
        case 'bool': return { type: 'bool', c: [e.v] };
        case 'name': {
            const v = look(e.n); if (!v) throw new Error('nobody knows ' + e.n);
            if (shifted && v.varying) return { type: v.type, c: v.c.map((c) => `(${c}+${c}_${shifted})`) };
            return v;
        }
        case 'dot': {
            const a = val(e.a); if (a.struct) { const v = a.struct[e.n]; if (!v) throw new Error('no ' + e.n); return v; }
            const at = [...e.n].map((c) => { const i = 'xyzw'.indexOf(c); return i < 0 ? 'rgba'.indexOf(c) : i; }); return { type: vecOf(at.length, inner(a.type)), c: at.map((i) => a.c[i]) };
        }
        case 'at': {
            const a = val(e.a), i = val(e.i);
            if (a.array) { const n = sizeOf(a.of), k = keep(i.c[0]); return { type: a.of, c: Array.from({ length: n }, (_, j) => keep(`${a.array}[${n}*${k}+${j}]`)) }; }
            const fixed = /^\d+$/.test(i.c[0]) ? +i.c[0] : null;
            if (a.type.startsWith('mat')) { const rows = +a.type[5]; if (fixed === null) throw new Error('a column by number'); return { type: vecOf(rows, 'f32'), c: a.c.slice(fixed * rows, fixed * rows + rows) }; }
            if (fixed !== null) return { type: inner(a.type), c: [a.c[fixed]] };
            const k = keep(i.c[0]); return { type: inner(a.type), c: [keep(a.c.reduceRight((rest, c, j) => (rest === null ? c : `(${k}===${j}?${c}:${rest})`), null))] };
        }
        case 'one': { const a = val(e.a), s = inner(a.type); return { type: a.type, free: a.free, c: a.c.map((c) => (e.op === '-' ? (s === 'i32' && !a.free ? `(-${c}|0)` : `(-${c})`) : e.op === '!' ? `(!${c})` : s === 'u32' ? `((~${c})>>>0)` : `(~${c})`)).map((c, i) => (isPlain(a.c[i]) && e.op === '-' ? c : keep(c))) }; }
        case 'two': return two(e.op, val(e.a), val(e.b));
        case 'call': return call(e);
        }
        throw new Error('what is ' + JSON.stringify(e).slice(0, 100));
    };
    const two = (op, a, b) => {
        [a, b] = same(a, b); const s = inner(a.type);
        if (op === '*' && (a.type.startsWith('mat') || b.type.startsWith('mat'))) {
            if (a.type.startsWith('mat') && b.type.startsWith('mat')) { const n = +a.type[3], r = +a.type[5], m = +b.type[3], out = []; for (let j = 0; j < m; j++) for (let i = 0; i < r; i++) out.push(keep(sum(Array.from({ length: n }, (_, k) => `${a.c[k * r + i]}*${b.c[j * n + k]}`)))); return { type: `mat${m}x${r}<f32>`, c: out }; }
            if (a.type.startsWith('mat') && b.c.length > 1) { const n = +a.type[3], r = +a.type[5]; return { type: vecOf(r, 'f32'), c: Array.from({ length: r }, (_, i) => keep(sum(Array.from({ length: n }, (_, k) => `${a.c[k * r + i]}*${b.c[k]}`)))) }; }
            if (b.type.startsWith('mat') && a.c.length > 1) { const n = +b.type[3], r = +b.type[5]; return { type: vecOf(n, 'f32'), c: Array.from({ length: n }, (_, i) => keep(sum(Array.from({ length: r }, (_, k) => `${a.c[k]}*${b.c[i * r + k]}`)))) }; }
            const m = a.type.startsWith('mat') ? a : b, k = m === a ? b : a; return { type: m.type, c: m.c.map((c) => keep(`(${c}*${k.c[0]})`)) };
        }
        const n = Math.max(a.c.length, b.c.length), x = spread(a, n), y = spread(b, n);
        if (['==', '!=', '<', '>', '<=', '>='].includes(op)) { const o = op === '==' ? '===' : op === '!=' ? '!==' : op; return { type: vecOf(n, 'bool'), c: x.map((c, i) => keep(`(${c}${o}${y[i]})`)) }; }
        if (op === '&&' || op === '||') return { type: 'bool', c: [keep(`(${x[0]}${op}${y[0]})`)] };
        const t = a.type.startsWith('mat') ? a.type : vecOf(n, s); return { type: t, free: a.free && b.free, c: x.map((c, i) => keep(bin(op, c, y[i], s))) };
    };
    const cast = (v, to) => { const from = inner(v.type); if (from === to || v.free && to === 'f32') return v.c; return v.c.map((c) => (to === 'f32' ? (from === 'bool' ? keep(`(${c}?1:0)`) : c) : to === 'i32' ? (from === 'bool' ? `(${c}?1:0)` : keep(`(${c}|0)`)) : to === 'u32' ? (from === 'f32' ? keep(`(${c}>0?${c}>>>0:0)`) : keep(`(${c}>>>0)`)) : keep(`(${c}!==0)`))); };
    const sumOf = sum;
    const call = (e) => {
        const n = SHORT[e.n] ?? e.n;
        if (n.startsWith('dpdx') || n.startsWith('dpdy') || n.startsWith('fwidth')) {
            const was = shifted, own = val(e.args[0]), d = (way) => { shifted = way; const v = val(e.args[0]); shifted = was; return v.c.map((c, i) => keep(`(${c}-${own.c[i]})`)); };
            if (n.startsWith('fwidth')) { const a = d('dx'), b = d('dy'); return { type: own.type, c: a.map((c, i) => keep(`(Math.abs(${c})+Math.abs(${b[i]}))`)) }; }
            return { type: own.type, c: d(n.startsWith('dpdx') ? 'dx' : 'dy') };
        }
        if (n.startsWith('texture')) return textureCall(n, e.args);
        const args = e.args.map(val);
        if (/^vec\d/.test(n)) { const s = n.includes('<') ? inner(n) : inner(args[0].type), size = +n[3], all = args.flatMap((a) => cast(a, s)); return { type: vecOf(size, s), c: all.length === 0 ? Array(size).fill('0') : all.length === 1 ? Array(size).fill(all[0]) : all.slice(0, size) }; }
        if (/^mat\d/.test(n)) { const t = n.includes('<') ? n : n + '<f32>'; return { type: t, c: args.length === 1 ? args[0].c.slice() : args.flatMap((a) => a.c) }; }
        if (n === 'f32' || n === 'i32' || n === 'u32' || n === 'bool') return { type: n, c: [cast(args[0], n)[0]] };
        if (n.startsWith('bitcast')) { const to = n.slice(8, -1), from = inner(args[0].type), s = inner(to); return { type: to, c: args[0].c.map((c) => keep(from === s ? c : from === 'f32' ? `bitsOf(${c}${s === 'u32' ? ')>>>0' : ')'}` : s === 'f32' ? `floatOf(${c})` : s === 'u32' ? `(${c}>>>0)` : `(${c}|0)`)) }; }
        if (n.startsWith('array')) { const m = /^array<(.*),(\d+)>$/.exec(n), t = keep('[' + args.flatMap((a) => a.c).join() + ']'); return { type: n, array: t, of: m?.[1] ?? args[0].type }; }
        if (fns[n]) {
            const fn = fns[n], list = fn.args.map((a, i) => { const t = SHORT[a.type] ?? a.type; if (args[i].texture) return args[i]; return spread({ c: args[i].free ? args[i].c : cast(args[i], inner(t)) }, sizeOf(t)); }).flat(), type = SHORT[fn.ret] ?? fn.ret;
            const size = type ? sizeOf(type) : 0;
            if (size === 1) return { type, c: [keep(`${n}(${list.join()})`)] };
            code.push(`${n}(${list.join()});`); return { type, c: Array.from({ length: size }, (_, i) => keep2(`r${i}`)) };
        }
        const a = args[0], all = (list) => list.reduce((s, v) => same(v, s)[1], list[0]), most = Math.max(...args.map((v) => v.c.length)), s = inner(all(args).type), type = vecOf(most, s), c = args.map((v) => spread(v, most)), each = (f) => ({ type, c: Array.from({ length: most }, (_, i) => keep(f(...c.map((v) => v[i])))) });
        if (n === 'abs' && s !== 'f32') return each((x) => `Math.abs(${x})`);
        if (F1[n]) return each((x) => fr(`${F1[n]}(${x})`));
        const once = () => { for (const v of c) for (let i = 0; i < v.length; i++) v[i] = keep(v[i]); };
        switch (n) {
        case 'fract': once(); return each((x) => fr(`${x}-Math.floor(${x})`));
        case 'max': once(); return each(maxOf); case 'min': once(); return each(minOf);
        case 'clamp': once(); return each((x, lo, hi) => minOf(keep(maxOf(x, lo)), hi)); case 'saturate': once(); return each((x) => minOf(keep(maxOf(x, '0')), '1'));
        case 'mix': once(); return each((x, y, t) => fr(`${fr(`${x}*${fr(`1-${t}`)}`)}+${fr(`${y}*${t}`)}`));
        case 'step': once(); return each((edge, x) => `(${x}>=${edge}?1:0)`);
        case 'smoothstep': once(); return each((lo, hi, x) => fr(`smooth(${lo},${hi},${x})`));
        case 'pow': return each((x, y) => fr(`Math.pow(${x},${y})`)); case 'atan2': return each((y, x) => `Math.atan2(${y},${x})`);
        case 'select': { const t = vecOf(Math.max(args[0].c.length, args[1].c.length), inner(same(args[0], args[1])[0].type)); return { type: t, c: Array.from({ length: sizeOf(t) }, (_, i) => keep(`(${c[2][i]}?${c[1][i]}:${c[0][i]})`)) }; }
        case 'dot': return { type: s, c: [keep(sumOf(a.c.map((x, i) => `${x}*${args[1].c[i]}`)))] };
        case 'length': once(); return { type: s, c: [keep(a.c.length === 1 ? `Math.abs(${c[0][0]})` : fr(`Math.sqrt(${sumOf(c[0].map((x) => `${x}*${x}`))})`))] };
        case 'distance': { const d = c[0].map((x, i) => keep(`(${x}-${c[1][i]})`)); return { type: s, c: [keep(`Math.sqrt(${sumOf(d.map((x) => `${x}*${x}`))})`)] }; }
        case 'normalize': { once(); const l = keep(fr(`1/${fr(`Math.sqrt(${sumOf(c[0].map((x) => `${x}*${x}`))})`)}`)); return { type, c: c[0].map((x) => keep(fr(`${x}*${l}`))) }; }
        case 'cross': { once(); const [p, q] = c; return { type, c: [[1, 2], [2, 0], [0, 1]].map(([i, j]) => keep(fr(`${fr(`${p[i]}*${q[j]}`)}-${fr(`${p[j]}*${q[i]}`)}`))) }; }
        case 'reflect': { once(); const d = keep(fr(`2*${sumOf(c[0].map((x, i) => `${x}*${c[1][i]}`))}`)); return { type, c: c[0].map((x, i) => keep(fr(`${x}-${fr(`${d}*${c[1][i]}`)}`))) }; }
        case 'any': return { type: 'bool', c: [keep(`(${a.c.join('||')})`)] }; case 'all': return { type: 'bool', c: [keep(`(${a.c.join('&&')})`)] };
        case 'transpose': { const m = +a.type[3], r = +a.type[5], out = []; for (let j = 0; j < r; j++) for (let i = 0; i < m; i++) out.push(a.c[i * r + j]); return { type: `mat${r}x${m}<f32>`, c: out }; }
        }
        throw new Error('nobody knows the function ' + n);
    };
    const keep2 = (s) => { const t = fresh(); code.push(`const ${t}=${s};`); return t; };
    const textureCall = (n, args) => {
        const name = args[0].n, given = look(name), k = given?.texture ?? name;
        if (!given?.texture) { if (!textures.has(name)) textures.set(name, globals[name]?.type); }
        const T = `T_${k}`, C = channels[k] ?? 4, type = globals[k]?.type ?? '', s = /<(\w+)/.exec(type)?.[1] ?? 'f32', depth = type.startsWith('texture_depth');
        if (n === 'textureDimensions') return { type: 'vec2<u32>', c: [`${T}.w`, `${T}.h`] };
        const back = (c) => ({ type: depth ? 'f32' : `vec4<${s}>`, c: depth ? [c[0]] : c });
        if (n === 'textureLoad') { const at = val(args[1]), x = keep(at.c[0]), y = keep(at.c[1]), i = keep(`(${x}>=0&&${y}>=0&&${x}<${T}.w&&${y}<${T}.h?(${y}*${T}.w+${x})*${C}:-1)`), d = keep2(`${T}.d`); return back([0, 1, 2, 3].map((j) => (j < C ? keep(`(${i}<0?0:${d}[${i}+${j}])`) : j === 3 ? '1' : '0'))); }
        if (/3d/.test(type) && !/Compare/.test(n)) { const at = val(args[2]); code.push(`trilinear(${T},${at.c[0]},${at.c[1]},${at.c[2]});`); return back([0, 1, 2, 3].map((j) => (j < C ? keep2(`r${j}`) : j === 3 ? '1' : '0'))); }
        const layered = /array|cube|3d/.test(type), uv = val(args[2]); if (layered) { if (/Compare/.test(n)) return { type: 'f32', c: ['1'] }; return { type: `vec4<f32>`, c: ['0', '0', '0', '1'] }; }
        if (/Compare/.test(n)) return { type: 'f32', c: ['1'] };
        code.push(`bilinear(${T},${uv.c[0]},${uv.c[1]});`); return back([0, 1, 2, 3].map((j) => (j < C ? keep2(`r${j}`) : j === 3 ? '1' : '0')));
    };
    const run = (list) => { for (const s of list) statement(s); };
    const inside = (list) => { scopes.push(new Map()); run(list); scopes.pop(); };
    const statement = (s) => {
        switch (s.s) {
        case 'block': code.push('{'); inside(s.body); code.push('}'); return;
        case 'var': {
            const type = SHORT[s.type] ?? s.type, v = s.e ? val(s.e) : null, t = type ?? v.type, id = `${s.n}$${++count}`;
            if (v?.array || t.startsWith('array')) { const m = /^array<(.*),(\d+)>$/.exec(t); code.push(`let ${id}=${v ? v.array : `new Float64Array(${sizeOf(m[1]) * +m[2]})`};`); scopes[scopes.length - 1].set(s.n, { type: t, array: id, of: m?.[1] ?? v.of }); return; }
            const f = fields(t, id), c = v ? (v.free ? spread(v, sizeOf(t)) : spread({ c: v.type === t ? v.c : cast(v, inner(t)) }, sizeOf(t))) : null; flat(f).forEach((n, i) => code.push(`let ${n}=${c ? c[i] : zero(t)};`)); scopes[scopes.length - 1].set(s.n, f); return;
        }
        case 'set': {
            let e = val(s.e);
            if (s.left.e === 'at') { const a = val(s.left.a); if (a.array) { const i = keep(val(s.left.i).c[0]), n = sizeOf(a.of); spread(e, n).forEach((c, j) => code.push(`${a.array}[${n}*${i}+${j}]${s.op ? s.op : ''}=${c};`)); return; } }
            const to = val(s.left);
            if (to.struct && e.struct) { const a = flat(to), b = flat(e); a.forEach((n, i) => code.push(`${n}=${b[i]};`)); return; }
            if (s.op) e = two(s.op, to, e.free ? { ...e, type: vecOf(e.c.length, inner(to.type)) } : e);
            const c = spread(e, to.c.length).map((x) => (/^(t\d+|-?[\d.]+|r\d)$/.test(x) ? x : keep2(x))); to.c.forEach((n, i) => code.push(`${n}=${c[i]};`)); return;
        }
        case 'if': { const c = val(s.c).c[0]; code.push(`if(${c}){`); inside(s.a); code.push('}'); if (s.b) { code.push('else{'); inside(s.b); code.push('}'); } return; }
        case 'for': {
            code.push('{'); scopes.push(new Map()); if (s.init) statement(s.init);
            // (the step stands first in the loop, passed over the first time: so `continue` needs no care)
            const first = `f${++count}`; code.push(`let ${first}=true;for(;;){${card ? `if(++looped>200000)throw new Error('a loop without an end');` : ''}`); if (s.step) { code.push(`if(!${first}){`); statement(s.step); code.push(`}${first}=false;`); }
            if (s.c) { const c = val(s.c).c[0]; code.push(`if(!${c})break;`); } inside(s.body); code.push('}'); scopes.pop(); code.push('}'); return;
        }
        case 'break': case 'continue': code.push(s.s + ';'); return;
        case 'discard': code.push('gone=true;return;'); return;
        case 'do': val(s.e); return;
        case 'return': {
            if (!s.e) { code.push('return;'); return; }
            const v = val(s.e); if (current.name === 'main') { flat(v).forEach((c, i) => code.push(`out[${i}]=${c};`)); code.push('return;'); return; }
            const type = SHORT[current.ret] ?? current.ret, c = v.type === type || v.free ? spread(v, sizeOf(type)) : cast(v, inner(type)); if (c.length === 1) code.push(`return ${c[0]};`); else { c.map((x) => keep2(x)).forEach((x, i) => code.push(`r${i}=${x};`)); code.push('return;'); } return;
        }
        }
        throw new Error('what is ' + s.s);
    };
    const uses = (node, n) => { if (!node || typeof node !== 'object') return false; if (Array.isArray(node)) return node.some((x) => uses(x, n)); if (node.e === 'name' && node.n === n) return true; return Object.values(node).some((x) => typeof x === 'object' && uses(x, n)); };
    const own = [], shared = [];
    for (const [n, g] of Object.entries(globals)) {
        const type = SHORT[g.type] ?? g.type;
        if (/^texture|^sampler/.test(type ?? '')) { names.set(n, { type, texture: n }); if (type.startsWith('texture')) textures.set(n, type); continue; }
        if (g.space.startsWith('uniform') || g.space.startsWith('storage')) { const f = fields(type, n); names.set(n, f); if (f.struct) for (const [m, v] of Object.entries(f.struct)) { const a = /^array<(.*),(\d+)>$/.exec(v.type); if (a) { v.array = `${n}_${m}`; v.of = a[1]; } uniforms.push({ name: `${n}.${m}`, type: v.type, c: v.array ? [v.array] : v.c, array: !!a }); } else uniforms.push({ name: n, type, c: f.c }); continue; }
        if (g.kind === 'const') { names.set(n, val(g.value)); continue; }
        const f = fields(type, `g_${n}`), outside = Object.values(fns).some((fn) => fn.name !== 'main' && uses(fn.body, n)); names.set(n, f); (outside ? shared : own).push([f, g]);
    }
    const head = [], body = [];
    for (const u of uniforms) head.push(`let ${u.c.join()};`);
    for (const [f] of shared) head.push(`let ${flat(f).join()};`);
    for (const n of textures.keys()) head.push(`let T_${n}=null;`);
    let inputs = [], outputs = [];
    for (const fn of Object.values(fns)) {
        current = fn; code = []; const scope = new Map(), list = []; scopes = [scope];
        for (const a of fn.args) { const type = SHORT[a.type] ?? a.type; if (/^texture|^sampler/.test(type)) { scope.set(a.name, { type, texture: a.name }); continue; } const f = fields(type, `a_${a.name}`); f.varying = fn.name === 'main' && !a.marks.some(([m]) => m === 'builtin'); scope.set(a.name, f); list.push(...flat(f)); if (fn.name === 'main') inputs.push({ name: a.name, type, builtin: a.marks.find(([m]) => m === 'builtin')?.[1] ?? null, n: sizeOf(type) }); }
        const wants = fn.name === 'main' && /dpd[xy]|fwidth/.test(text); if (wants) for (const i of inputs) if (!i.builtin) { i.slopes = true; for (const w of ['dx', 'dy']) for (const c of scope.get(i.name).c) list.push(`${c}_${w}`); }
        if (fn.name === 'main') { code.push('gone=false;looped=0;'); for (const [f] of own) { const type = f.type; flat(f).forEach((n) => code.push(`let ${n}=${type === 'bool' ? 'false' : '0'};`)); } for (const [f] of shared) flat(f).forEach((n) => code.push(`${n}=0;`)); const r = names.get(Object.entries(globals).find(([, g]) => g.type === fn.ret)?.[0]); outputs = r?.struct ? Object.entries(r.struct).map(([m, v]) => ({ name: m, n: v.c.length })) : [{ name: 'result', n: sizeOf(SHORT[fn.ret] ?? fn.ret) }]; }
        run(fn.body); body.push(`function ${fn.name}(${list.join()}){${code.join('\n')}}`);
    }
    const names1 = uniforms.map((u) => (u.array ? `if(U[${JSON.stringify(u.name)}])${u.c[0]}=U[${JSON.stringify(u.name)}];` : `{const v=U[${JSON.stringify(u.name)}];if(v){${u.c.map((c, i) => (card ? `${c}=typeof v[${i}]==='number'?fr(v[${i}]):v[${i}];` : `${c}=v[${i}];`)).join('')}}}`)).join('\n');
    const js = `"use strict";const fr=Math.fround;let looped=0;let ${Array.from({ length: 16 }, (_, i) => `r${i}=0`).join()},gone=false;const out=new Float64Array(${outputs.reduce((s, o) => s + o.n, 0)});
const smooth=(a,b,x)=>{const t=(x-a)/(b-a),u=t>0?(t<1?t:1):0;return u*u*(3-2*u)},pow2=(x)=>Math.pow(2,x),rsqrt=(x)=>1/Math.sqrt(x),even=(x)=>{const f=Math.floor(x),d=x-f;return d<0.5?f:d>0.5?f+1:f%2===0?f:f+1};
const F=new Float32Array(1),I=new Int32Array(F.buffer),bitsOf=(x)=>{F[0]=x;return I[0]},floatOf=(x)=>{I[0]=x;return F[0]};
function trilinear(T,u,v,s){const w=T.w,h=T.h,n=T.n,c=T.c,d=T.d,x=u*w-0.5,y=v*h-0.5,z=s*n-0.5,xf=Math.floor(x),yf=Math.floor(y),zf=Math.floor(z),fx=x-xf,fy=y-yf,fz=z-zf,on=(i,m)=>T.repeat?((i%m)+m)%m:i<0?0:i<m?i:m-1,
 x0=on(xf,w),x1=on(xf+1,w),y0=on(yf,h),y1=on(yf+1,h),z0=T.repeatR?((zf%n)+n)%n:zf<0?0:zf<n?zf:n-1,z1=T.repeatR?(((zf+1)%n)+n)%n:zf+1<0?0:zf+1<n?zf+1:n-1,of=(j)=>{const g=(z)=>{const a=(z*h+y0)*w,b=(z*h+y1)*w,p=d[(a+x0)*c+j],q=d[(a+x1)*c+j],r=d[(b+x0)*c+j],t=d[(b+x1)*c+j],e=p+(q-p)*fx;return e+(r+(t-r)*fx-e)*fy},k=g(z0);return k+(g(z1)-k)*fz};
 r0=of(0);r1=c>1?of(1):0;r2=c>2?of(2):0;r3=c>3?of(3):1}
function bilinear(T,u,v){const w=T.w,h=T.h,c=T.c,d=T.d;let x=u*w-0.5,y=v*h-0.5;if(!T.linear){x=Math.floor(u*w);y=Math.floor(v*h);if(T.repeat){x=((x%w)+w)%w;y=((y%h)+h)%h}x=x>0?(x<w?x:w-1):0;y=y>0?(y<h?y:h-1):0;const i=(y*w+x)*c;r0=d[i];r1=c>1?d[i+1]:0;r2=c>2?d[i+2]:0;r3=c>3?d[i+3]:1;return}
let x0=Math.floor(x),y0=Math.floor(y),x1=x0+1,y1=y0+1;const fx=x-x0,fy=y-y0;if(T.repeat){x0=((x0%w)+w)%w;x1=((x1%w)+w)%w;y0=((y0%h)+h)%h;y1=((y1%h)+h)%h}else{x0=x0>0?(x0<w?x0:w-1):0;x1=x1>0?(x1<w?x1:w-1):0;y0=y0>0?(y0<h?y0:h-1):0;y1=y1>0?(y1<h?y1:h-1):0}
const a=(y0*w+x0)*c,b=(y0*w+x1)*c,e=(y1*w+x0)*c,f=(y1*w+x1)*c,ka=(1-fx)*(1-fy),kb=fx*(1-fy),ke=(1-fx)*fy,kf=fx*fy;r0=d[a]*ka+d[b]*kb+d[e]*ke+d[f]*kf;if(c>1)r1=d[a+1]*ka+d[b+1]*kb+d[e+1]*ke+d[f+1]*kf;if(c>2)r2=d[a+2]*ka+d[b+2]*kb+d[e+2]*ke+d[f+2]*kf;if(c>3)r3=d[a+3]*ka+d[b+3]*kb+d[e+3]*ke+d[f+3]*kf}
${head.join('\n')}
${body.join('\n')}
return {main,out,get gone(){return gone},bind(U,X){${names1}
${[...textures.keys()].map((n) => `if(X[${JSON.stringify(n)}])T_${n}=X[${JSON.stringify(n)}];`).join('')}}};`;
    const program = new Function(js)();
    return Object.assign(program, { inputs, outputs, uniforms: uniforms.map((u) => u.name), textures: [...textures.keys()], js, file });
}
