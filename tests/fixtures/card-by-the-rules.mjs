// A card that draws nothing but takes the rules of WebGPU seriously, and a page around it whose tasks end when a test says so.
//
// What it does in the order in which it is told: every picture, list and level has a "token", a number made from everything that went into it. A pass mixes
// the tokens of all it is given (values, lists, pictures, settings) into the token of what it draws into; copies, compute shaders and uploads do the same. So two
// runs of a program have told the card the same if, and only if, `gpu.trace` is the same and whoever looked has seen the same tokens.
//
// What it refuses, as the specification has it:
//   queue.submit()     if one job of the list is invalid, or uses something that is destroyed, mapped or over, NONE of the list is done, and a validation
//                      error goes to the innermost error scope that is open AT THAT MOMENT, or else to `onuncapturederror`
//   encoder.finish()   a pass that samples what it draws into, a pipeline of another form, a pipeline that is invalid: the job is invalid
//   queue.writeBuffer  negative sizes throw a TypeError ([EnforceRange]), too large ones an OperationError
//   the picture of a canvas lives until the end of the task (or until the canvas gets another size, is configured again, or is handed on with
//   transferToImageBitmap()); so does what importExternalTexture() made from a video; what it made from a VideoFrame until that is closed
//
// The page: `await page.frame(f)` is one turn of the browser: requestAnimationFrame callbacks and f, then all microtasks, then the canvases are shown and all that
// lives only for a task ends, then timers that are due, then promises of the card (mapAsync, onSubmittedWorkDone ..).

const real = {setTimeout:globalThis.setTimeout, setImmediate:globalThis.setImmediate, clearTimeout:globalThis.clearTimeout};
globalThis.GPUTextureUsage = {COPY_SRC:1, COPY_DST:2, TEXTURE_BINDING:4, STORAGE_BINDING:8, RENDER_ATTACHMENT:16};
globalThis.GPUBufferUsage = {MAP_READ:1, MAP_WRITE:2, COPY_SRC:4, COPY_DST:8, INDEX:16, VERTEX:32, UNIFORM:64, STORAGE:128, INDIRECT:256, QUERY_RESOLVE:512};
globalThis.GPUMapMode = {READ:1, WRITE:2};
globalThis.GPUColorWrite = {RED:1, GREEN:2, BLUE:4, ALPHA:8, ALL:15};
globalThis.GPUShaderStage = {VERTEX:1, FRAGMENT:2, COMPUTE:4};

/** A short number for a text, or for bytes. */
export const mix = (...parts) => {
    const text = parts.join('\u0001'); let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(36) + (a >>> 0).toString(36);
};
const ofBytes = bytes => { let a = 0x811c9dc5, b = 0x1b873593; for (let i = 0; i < bytes.length; i++) { a = Math.imul(a ^ bytes[i], 16777619); b = Math.imul(b + bytes[i] + 0x9e3779b9 | 0, 2654435761) ^ (b >>> 15); } return (b >>> 0).toString(36) + (a >>> 0).toString(36); };
const bytesOf = (data, from = 0, length) => ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset + from, length ?? data.byteLength - from) : new Uint8Array(data, from, length);
const range = (n, what) => { if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > Number.MAX_SAFE_INTEGER) throw new TypeError(`Failed to execute '${what}': Value is outside the 'unsigned long long' value range (${n}).`); return Math.floor(n); };
const fill = (bytes, from, length, token) => { let s = 0; for (const c of token) s = Math.imul(s ^ c.charCodeAt(0), 16777619) >>> 0; for (let i = 0; i < length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; bytes[from + i] = s & 255; } };
/** Names without the running numbers that three gives (two runs in one process have others). */
export const plainName = label => String(label ?? '').replace(/^renderPipeline_|_\d+$/g, '').replace(/^(renderContext|computeGroup|copyFramebufferToTexture|copyTextureToTexture|occlusionQuerySet)_[\d_]+$/, '$1');

class RenderBundleEncoder {}
globalThis.GPURenderBundleEncoder = RenderBundleEncoder;

// ------------------------------------------------------------------------------------------------------------------------------ the page

export const page = (() => {
    let timers = [], frames = [], arrivals = [], now = 1000, id = 0; const brief = new Set(), canvases = new Set(), log = {timers:0};
    globalThis.self ??= globalThis; globalThis.performance.now = () => now;
    globalThis.setTimeout = (f, ms = 0, ...a) => { const t = {id:++id, at:now + Math.max(0, ms || 0), f:() => f(...a), unref() { return this; }, ref() { return this; }}; timers.push(t); return t; };
    globalThis.clearTimeout = t => { timers = timers.filter(x => x !== t && x.id !== t); };
    globalThis.requestAnimationFrame = f => { const n = ++id; frames.push({id:n, f}); return n; }; globalThis.cancelAnimationFrame = n => { frames = frames.filter(x => x.id !== n); };
    const settle = () => new Promise(done => real.setImmediate(done));                     // (all microtasks have run by then)
    const end = () => { for (const c of canvases) c.present(); for (const b of brief) b.end(); brief.clear(); };
    const self = {
        brief, canvases, throttled:false, get now() { return now; }, get timers() { return timers.length; },
        later:f => arrivals.push(f),
        /** One task: f and its microtasks; then whatever lives for a task only is over. Returns what f returns. */
        async task(f) { await settle(); let result, failed, thrown; try { result = f?.(); result?.catch?.(() => {}); } catch (e) { failed = true; thrown = e; } await settle(); end(); if (failed) throw thrown; return result; },
        async frame(f) {
            now += 16; const due = frames; frames = [];
            const result = await self.task(() => { for (const {f:each} of due) each(now); return f?.(); });
            if (self.throttled === false) await self.runTimers(); const come = arrivals; arrivals = []; for (const a of come) await self.task(a); return result;
        },
        async runTimers() { for (let k = 0; k < 50; k++) { const due = timers.filter(t => t.at <= now); if (due.length === 0) return; timers = timers.filter(t => t.at > now); for (const t of due) { log.timers++; await self.task(t.f); } } },
        /** Turns the browser until a promise is there. */
        async until(promise, most = 400) { let over = false, value, error; promise.then(v => { over = true; value = v; }, e => { over = true; error = e ?? new Error('no reason'); }); for (let i = 0; i < most && !over; i++) await self.frame(); if (error) throw error; if (!over) throw new Error('it never came'); return value; },
    };
    return self;
})();

// ------------------------------------------------------------------------------------------------------------------------------ the card

export function strictGPU({name = 'card', features = ['core-features-and-limits', 'float32-filterable', 'depth32float-stencil8', 'texture-compression-bc', 'rg11b10ufloat-renderable', 'timestamp-query']} = {}) {
    let serial = 0, clock = 0; const trace = [], errors = [], scopes = [], draws = [], submits = [], listeners = {uncapturederror:[]};
    const gpu = {trace, errors, draws, submits, scopes, name, strict:true, detail:false};

    const raise = (message, filter = 'validation') => {
        const scope = scopes.findLast(s => s.filter === filter), error = {message, constructor:{name:'GPUValidationError'}};
        errors.push({to:scope ? 'scope' : 'uncaptured', message}); if (scope) { scope.error ??= error; return; }
        page.later(() => { device.onuncapturederror?.({error}); for (const f of listeners.uncapturederror) f({error}); });
    };

    class Thing { constructor(label = '') { this.label = label; this.id = ++serial; this.destroyed = false; } destroy() { this.destroyed = true; } }
    class Buffer extends Thing {
        constructor({size, usage = 0, label, mappedAtCreation = false}) { super(label); if (mappedAtCreation && size % 4) throw new RangeError('createBuffer: the size of a buffer that is mapped at creation is a multiple of 4'); this.size = size; this.usage = usage; this.bytes = new Uint8Array(size); this.version = 0; this.mapState = mappedAtCreation ? 'mapped' : 'unmapped'; this.live = mappedAtCreation; }
        get token() { if (this.seen !== this.version) { this.seen = this.version; this._token = ofBytes(this.bytes); } return this._token; }
        part(offset = 0, size = this.size - offset) { return offset === 0 && size === this.size ? this.token : ofBytes(this.bytes.subarray(offset, offset + size)); }
        getMappedRange(offset = 0, size = this.size - offset) { if (this.mapState !== 'mapped') throw new Error('OperationError: the buffer is not mapped'); if (this.live) return offset === 0 && size === this.size ? this.bytes.buffer : (() => { throw new Error('(only the whole of it, here)'); })(); return this.snapshot.slice(offset, offset + size).buffer; }
        unmap() { if (this.live) this.version++; this.live = false; this.mapState = 'unmapped'; }
        destroy() { super.destroy(); this.mapState = 'unmapped'; }
        mapAsync(mode, offset = 0, size = this.size - offset) {
            if (this.destroyed || this.mapState !== 'unmapped') { raise(`mapAsync: buffer "${this.label}" is ${this.destroyed ? 'destroyed' : this.mapState}`); return Promise.reject(new Error(`OperationError: buffer "${this.label}" cannot be mapped`)); }
            this.mapState = 'pending'; const snapshot = this.bytes.slice();         // (after everything that was submitted before)
            return new Promise((resolve, reject) => page.later(() => { if (this.destroyed || this.mapState !== 'pending') return reject(new Error('AbortError: unmapped or destroyed meanwhile')); this.mapState = 'mapped'; this.snapshot = snapshot; resolve(); }));
        }
    }
    class Texture extends Thing {
        constructor({label, size, format, mipLevelCount = 1, sampleCount = 1, dimension = '2d', usage = 0, textureBindingViewDimension}) {
            super(label); const [w, h = 1, d = 1] = Array.isArray(size) ? size : [size.width, size.height ?? 1, size.depthOrArrayLayers ?? 1];
            if (!(w >= 1 && h >= 1 && d >= 1)) raise(`createTexture: "${this.label}" has the size ${w}x${h}x${d}`);
            Object.assign(this, {width:w, height:h, depthOrArrayLayers:d, format, mipLevelCount, sampleCount, dimension, usage, textureBindingViewDimension}); this.content = new Map();
        }
        token(mip = 0, layer = 0) { return this.content.get(mip + '/' + layer) ?? '0'; }
        put(mip, layer, token) { this.content.set(mip + '/' + layer, token); }
        createView(d = {}) {
            const dimension = d.dimension ?? (this.dimension === '3d' ? '3d' : this.depthOrArrayLayers > 1 ? '2d-array' : '2d'), baseMipLevel = d.baseMipLevel ?? 0, baseArrayLayer = d.baseArrayLayer ?? 0;
            return {texture:this, label:d.label, dimension, aspect:d.aspect ?? 'all', baseMipLevel, mipLevelCount:d.mipLevelCount ?? this.mipLevelCount - baseMipLevel, baseArrayLayer, arrayLayerCount:d.arrayLayerCount ?? (dimension === '2d' ? 1 : dimension === 'cube' ? 6 : dimension === '3d' ? this.depthOrArrayLayers : this.depthOrArrayLayers - baseArrayLayer)};
        }
    }
    class QuerySet extends Thing { constructor({label, type, count}) { super(label); this.type = type; this.count = count; this.values = new BigUint64Array(count); } }

    const nameOf = t => `${t.label || 'no name'}`, tokenOf = view => { const all = []; for (let m = 0; m < view.mipLevelCount; m++) for (let l = 0; l < view.arrayLayerCount; l++) all.push(view.texture.token(view.baseMipLevel + m, view.baseArrayLayer + l)); return all.length === 1 ? all[0] : mix(...all); };
    const overlap = (a, b) => a.texture === b.texture && a.baseMipLevel < b.baseMipLevel + b.mipLevelCount && b.baseMipLevel < a.baseMipLevel + a.mipLevelCount && a.baseArrayLayer < b.baseArrayLayer + b.arrayLayerCount && b.baseArrayLayer < a.baseArrayLayer + a.arrayLayerCount;
    const formOf = (colours, depth, samples) => `${[...colours].map(c => c ?? '-').join('+')} | ${depth ?? '-'} | x${samples ?? 1}`;

    // what a draw or a dispatch is given, and what it may write
    const given = (state, more) => ({pipeline:state.pipeline, groups:state.groups.slice(0, state.pipeline?.groups ?? state.groups.length), ...more});
    const resources = d => d.groups.flatMap(g => g ? g.entries.map(e => ({...e, kind:g.kinds.get(e.binding)})) : []);
    const usesOf = d => [...resources(d).map(({resource:r}) => r?.texture ?? r?.buffer ?? (r?.film ? r : undefined)), ...(d.vertices ?? []).map(v => v?.buffer), d.index?.buffer, d.indirect?.buffer].filter(Boolean);

    const makePass = (encoder, kind, descriptor = {}) => {
        const own = kind === 'bundle' ? null : {kind, label:plainName(descriptor.label), draws:[], colours:[], depth:null};
        const state = {groups:[], pipeline:null, vertices:[], index:null, viewport:'', scissor:'', stencil:0, blend:''}; let form = '', open = true;
        const fault = text => { encoder.error ??= text; };
        if (kind === 'render') {
            own.colours = [...descriptor.colorAttachments].filter(Boolean).map(a => ({view:a.view, slice:a.depthSlice, resolve:a.resolveTarget, load:a.loadOp, store:a.storeOp, clear:a.clearValue ? [a.clearValue.r, a.clearValue.g, a.clearValue.b, a.clearValue.a].join() : ''}));
            const ds = descriptor.depthStencilAttachment; if (ds) own.depth = {view:ds.view, load:ds.depthLoadOp, store:ds.depthStoreOp, clear:ds.depthClearValue, stencilLoad:ds.stencilLoadOp, stencilClear:ds.stencilClearValue};
            form = formOf(own.colours.map(c => c.view.texture.format), own.depth?.view.texture.format, (own.colours[0]?.view ?? own.depth?.view)?.texture.sampleCount);
            own.occlusion = descriptor.occlusionQuerySet; for (const c of own.colours) { if (!(c.view?.texture instanceof Texture)) fault('a pass without a picture to draw into'); if (c.view.texture.sampleCount > 1 && c.resolve && c.resolve.texture.format !== c.view.texture.format) fault('resolves into another format'); }
        } else if (kind === 'bundle') form = formOf(descriptor.colorFormats, descriptor.depthStencilFormat, descriptor.sampleCount);
        if (own && descriptor.timestampWrites) own.times = {set:descriptor.timestampWrites.querySet, first:descriptor.timestampWrites.beginningOfPassWriteIndex, last:descriptor.timestampWrites.endOfPassWriteIndex};
        if (own) encoder.ops.push(own); const list = kind === 'bundle' ? encoder.recorded : own.draws;
        const draw = (what, args, indirect = null) => {
            if (!open) throw new Error('the pass is over'); const p = state.pipeline; if (!p) return fault(`${what} without a pipeline`); if (p.invalid) return fault(`[Invalid Pipeline "${nameOf(p)}"] is invalid`); if (p.form && p.form !== form) return fault(`pipeline "${nameOf(p)}" is for ${p.form}, the pass is ${form}`);
            for (let i = 0; i < (p.groups ?? 0); i++) if (!state.groups[i]) return fault(`group ${i} of "${nameOf(p)}" is missing`);
            list.push(given(state, {what, args:args.join(), vertices:state.vertices.slice(0, p.slots ?? 0), index:what.startsWith('drawIndexed') ? state.index : null, indirect, viewport:state.viewport, scissor:state.scissor, stencil:state.stencil, blend:state.blend}));
        };
        const conflicts = () => {
            const drawnInto = [...own.colours.map(c => c.view), ...own.colours.map(c => c.resolve).filter(Boolean), own.depth?.view].filter(Boolean), seen = [], painted = [];
            for (const d of own.draws) for (const {resource:r, kind:k} of resources(d)) if (r?.texture) (k === 'paints' ? painted : seen).push(r);
            for (const a of [...drawnInto, ...painted]) for (const b of seen) if (overlap(a, b)) fault(`picture "${nameOf(a.texture)}" is written and sampled in one pass`);
        };
        const pass = {
            form, setPipeline(p) { state.pipeline = p; }, setBindGroup(i, g) { state.groups[i] = g; }, setVertexBuffer(i, buffer, offset = 0, size) { state.vertices[i] = {buffer, offset, size}; }, setIndexBuffer(buffer, format, offset = 0, size) { state.index = {buffer, offset, size, format}; },
            draw:(...a) => draw('draw', a), drawIndexed:(...a) => draw('drawIndexed', a), drawIndirect:(buffer, offset) => draw('drawIndirect', [], {buffer, offset, size:16}), drawIndexedIndirect:(buffer, offset) => draw('drawIndexedIndirect', [], {buffer, offset, size:20}),
            pushDebugGroup() {}, popDebugGroup() {}, insertDebugMarker() {},
        };
        if (kind !== 'bundle') Object.assign(pass, {
            setViewport(...v) { state.viewport = v.join(); }, setScissorRect(...v) { state.scissor = v.join(); }, setStencilReference(n) { state.stencil = n; }, setBlendConstant(c) { state.blend = [c.r, c.g, c.b, c.a].join(); },
            beginOcclusionQuery(i) { own.queries ??= []; own.queries.push(i); }, endOcclusionQuery() {},
            executeBundles(bundles) { for (const b of bundles) { if (b.error) fault(`[Invalid RenderBundle] ${b.error}`); if (b.form !== form) fault(`a bundle for ${b.form} in a pass of ${form}`); for (const d of b.recorded) list.push({...d, viewport:state.viewport, scissor:state.scissor, stencil:state.stencil, blend:state.blend, replayed:true}); } Object.assign(state, {groups:[], pipeline:null, vertices:[], index:null}); },
            dispatchWorkgroups:(...a) => draw('dispatch', a), dispatchWorkgroupsIndirect:(buffer, offset) => draw('dispatchIndirect', [], {buffer, offset, size:12}),
            end() { if (!open) throw new Error('ended twice'); open = false; encoder.openPass = null; if (kind === 'render') conflicts(); },
        });
        if (kind !== 'bundle') { if (encoder.openPass) fault('a pass is begun while another one is open'); encoder.openPass = pass; }
        return pass;
    };

    // ------------------------------------------------------------------------------------------------------------------ what the card does

    const saw = new Map();
    const look = d => {           // everything that goes into a draw, as it is now
        const parts = [plainName(nameOf(d.pipeline)), d.what, d.args, d.viewport, d.scissor, d.stencil, d.blend], numbers = [], pictures = [];
        for (const {resource:r, kind} of resources(d)) {
            if (r?.texture) { const token = tokenOf(r); parts.push(token); pictures.push({name:nameOf(r.texture), token, kind}); }
            else if (r?.buffer) { parts.push(r.buffer.part(r.offset, r.size)); numbers.push(r.buffer); }
            else if (r?.film) { parts.push(r.token); pictures.push({name:'film', token:r.token}); } else parts.push(JSON.stringify(r?.sampler ?? null));
        }
        for (const v of d.vertices ?? []) parts.push(v ? v.buffer.part(v.offset, v.size) : ''); if (d.index) parts.push(d.index.buffer.part(d.index.offset, d.index.size)); if (d.indirect) parts.push(ofBytes(d.indirect.buffer.bytes.subarray(d.indirect.offset, d.indirect.offset + d.indirect.size)));
        return {token:mix(...parts), numbers, pictures};
    };
    const paint = (d, token) => { for (const {resource:r, kind, binding} of resources(d)) { if (kind !== 'paints') continue; if (r.texture) { for (let m = 0; m < r.mipLevelCount; m++) for (let l = 0; l < r.arrayLayerCount; l++) r.texture.put(r.baseMipLevel + m, r.baseArrayLayer + l, mix(r.texture.token(r.baseMipLevel + m, r.baseArrayLayer + l), token, binding)); } else if (r.buffer) { fill(r.buffer.bytes, r.offset ?? 0, r.size ?? r.buffer.size - (r.offset ?? 0), mix(r.buffer.part(r.offset, r.size), token, binding)); r.buffer.version++; } } };
    const act = {
        render(op) {
            const into = op.colours.map(c => ({...c, layer:c.view.baseArrayLayer + (c.slice ?? 0), token:c.load === 'clear' ? `clear ${c.clear}` : c.view.texture.token(c.view.baseMipLevel, c.view.baseArrayLayer + (c.slice ?? 0))})), {depth} = op;
            let deep = depth ? (depth.load === 'clear' ? `clear ${depth.clear}` : tokenOf(depth.view)) + '/' + (depth.stencilLoad === 'clear' ? depth.stencilClear : '') : ''; const said = [], target = op.colours[0]?.view.texture ?? depth?.view.texture;
            for (const d of op.draws) {
                const {token, numbers, pictures} = look(d); into.forEach((c, i) => { c.token = mix(c.token, token, i, deep); }); deep = mix(deep, token); paint(d, token);
                draws.push({pipeline:plainName(nameOf(d.pipeline)), target:nameOf(target), layer:op.colours[0]?.view.baseArrayLayer ?? 0, width:target.width, replayed:d.replayed === true, args:d.args, what:d.what, token, pictures, textures:pictures.map(p => p.name), buffers:numbers.map(b => new Float32Array(b.bytes.slice(0, b.size & ~3).buffer)), vertices:(d.vertices ?? []).filter(Boolean).map(v => new Float32Array(v.buffer.bytes.slice(0, v.buffer.size & ~3).buffer)), viewport:d.viewport});
                said.push(`${plainName(nameOf(d.pipeline))}:${token}`);
            }
            for (const c of into) { c.view.texture.put(c.view.baseMipLevel, c.layer, c.store === 'discard' ? 'discarded' : c.token); if (c.resolve) c.resolve.texture.put(c.resolve.baseMipLevel, c.resolve.baseArrayLayer, mix('resolved', c.token)); }
            if (depth) for (let l = 0; l < depth.view.arrayLayerCount; l++) depth.view.texture.put(depth.view.baseMipLevel, depth.view.baseArrayLayer + l, depth.store === 'discard' ? 'discarded' : mix('depth', deep));
            for (const q of op.queries ?? []) op.occlusion.values[q] = BigInt(parseInt(mix(deep, q).slice(0, 4), 36) % 3); times(op);
            return `draw into "${nameOf(target)}"${op.colours[0] ? ` ${op.colours[0].view.baseMipLevel}/${into[0].layer}` : ''} (${op.colours.map(c => c.load).join() || depth?.load}) [${said.join(', ')}] = ${into.map(c => c.token).join() || deep}`;
        },
        compute(op) { const said = []; for (const d of op.draws) { const {token} = look(d); paint(d, token); said.push(`${plainName(nameOf(d.pipeline))}:${token}`); draws.push({pipeline:plainName(nameOf(d.pipeline)), target:'(compute)', what:d.what, token, buffers:resources(d).filter(e => e.resource?.buffer).map(e => new Float32Array(e.resource.buffer.bytes.slice(0, e.resource.buffer.size & ~3).buffer)), textures:[], pictures:[], vertices:[]}); } times(op); return `compute [${said.join(', ')}]`; },
        pictureToPicture({from, to, size}) { for (let l = 0; l < (size.depthOrArrayLayers ?? 1); l++) { const s = from.texture.token(from.mip, from.z + l), whole = to.x === 0 && to.y === 0 && from.x === 0 && from.y === 0 && size.width >= Math.max(1, to.texture.width >> to.mip) && size.height >= Math.max(1, to.texture.height >> to.mip); to.texture.put(to.mip, to.z + l, whole ? mix('copy', s, size.width, size.height) : mix('part', to.texture.token(to.mip, to.z + l), s, from.x, from.y, to.x, to.y, size.width, size.height)); } return `copy "${nameOf(from.texture)}" (${from.texture.token(from.mip, from.z)}) to "${nameOf(to.texture)}" = ${to.texture.token(to.mip, to.z)}`; },
        pictureToBuffer({from, to, size}) { const token = mix(from.texture.token(from.mip, from.z), from.x, from.y, size.width, size.height); fill(to.buffer.bytes, to.offset ?? 0, to.buffer.size - (to.offset ?? 0), token); to.buffer.version++; return `read "${nameOf(from.texture)}" ${from.mip}/${from.z} (${from.texture.token(from.mip, from.z)})`; },
        bufferToPicture({from, to, size}) { to.texture.put(to.mip, to.z, mix('from a buffer', from.buffer.token, from.offset ?? 0, to.x, to.y, size.width, size.height)); return `copy a buffer to "${nameOf(to.texture)}" = ${to.texture.token(to.mip, to.z)}`; },
        bufferToBuffer({from, at, to, toAt, size}) { to.bytes.set(from.bytes.subarray(at, at + size), toAt); to.version++; return `copy a buffer of ${size} (${ofBytes(from.bytes.subarray(at, at + size))})`; },
        clearBuffer({to, at, size}) { to.bytes.fill(0, at, at + size); to.version++; return 'clear a buffer'; },
        resolve({set, first, count, to, at}) { to.bytes.set(new Uint8Array(set.values.slice(first, first + count).buffer), at); to.version++; return `resolve ${count} queries (${ofBytes(new Uint8Array(set.values.slice(first, first + count).buffer))})`; },
    };
    const times = op => { if (!op.times) return; if (op.times.first !== undefined) op.times.set.values[op.times.first] = BigInt(++clock * 1000); if (op.times.last !== undefined) op.times.set.values[op.times.last] = BigInt(++clock * 1000); };
    const opUses = op => op.kind === 'render' || op.kind === 'compute' ? [...op.colours.flatMap(c => [c.view.texture, c.resolve?.texture]), op.depth?.view.texture, op.times?.set, op.queries?.length ? op.occlusion : null, ...op.draws.flatMap(usesOf)].filter(Boolean) : op.uses;

    const origin = (o = {}) => Array.isArray(o) ? {x:o[0] ?? 0, y:o[1] ?? 0, z:o[2] ?? 0} : {x:o.x ?? 0, y:o.y ?? 0, z:o.z ?? 0}, place = t => ({texture:t.texture, mip:t.mipLevel ?? 0, ...origin(t.origin)}), extent = s => Array.isArray(s) ? {width:s[0], height:s[1] ?? 1, depthOrArrayLayers:s[2] ?? 1} : {width:s.width, height:s.height ?? 1, depthOrArrayLayers:s.depthOrArrayLayers ?? 1};
    const createCommandEncoder = ({label} = {}) => {
        const encoder = {ops:[], error:null, openPass:null}; let over = false; const add = (kind, uses, more) => { if (encoder.openPass) encoder.error ??= `${kind} while a pass is open`; encoder.ops.push({kind, uses, ...more}); };
        const fits = (p, size, what) => { const w = Math.max(1, p.texture.width >> p.mip), h = Math.max(1, p.texture.height >> p.mip); if (p.x + size.width > w || p.y + size.height > h || p.z + size.depthOrArrayLayers > (p.texture.depthOrArrayLayers)) encoder.error ??= `${what}: the region ${p.x},${p.y},${p.z} + ${size.width}x${size.height} is outside of "${nameOf(p.texture)}" (${w}x${h})`; };
        return {
            beginRenderPass:d => makePass(encoder, 'render', d), beginComputePass:(d = {}) => makePass(encoder, 'compute', d),
            copyTextureToTexture(a, b, s) { const from = place(a), to = place(b), size = extent(s); fits(from, size, 'copyTextureToTexture'); fits(to, size, 'copyTextureToTexture'); if (from.texture.format !== to.texture.format) encoder.error ??= 'copyTextureToTexture: another format'; add('pictureToPicture', [from.texture, to.texture], {from, to, size}); },
            copyTextureToBuffer(a, b, s) { const from = place(a), size = extent(s); fits(from, size, 'copyTextureToBuffer'); add('pictureToBuffer', [from.texture, b.buffer], {from, to:{buffer:b.buffer, offset:b.offset}, size}); },
            copyBufferToTexture(a, b, s) { const to = place(b), size = extent(s); fits(to, size, 'copyBufferToTexture'); add('bufferToPicture', [a.buffer, to.texture], {from:{buffer:a.buffer, offset:a.offset}, to, size}); },
            copyBufferToBuffer(from, at, to, toAt, size) { if (to === undefined || typeof at !== 'number') { [from, at, to, toAt, size] = [from, 0, at, 0, to ?? from.size]; } if (at + size > from.size || toAt + size > to.size) encoder.error ??= 'copyBufferToBuffer: outside of a buffer'; add('bufferToBuffer', [from, to], {from, at, to, toAt, size}); },
            clearBuffer(to, at = 0, size = to.size - at) { add('clearBuffer', [to], {to, at, size}); },
            resolveQuerySet(set, first, count, to, at) { add('resolve', [set, to], {set, first, count, to, at}); },
            pushDebugGroup() {}, popDebugGroup() {}, insertDebugMarker() {},
            finish() { if (over) encoder.error ??= 'finished twice'; over = true; if (encoder.openPass) encoder.error ??= 'a pass is still open'; if (encoder.error) raise(`While finishing [CommandEncoder "${plainName(label)}"]: ${encoder.error}`); return {label:plainName(label), ops:encoder.ops, error:encoder.error, submitted:false}; },
        };
    };

    // ------------------------------------------------------------------------------------------------------------------ the queue and the device

    const queue = {
        label:'',
        submit(list) {
            list = [...list]; const wrong = [];
            for (const c of list) { if (!c || !c.ops) throw new TypeError("Failed to execute 'submit' on 'GPUQueue': Failed to convert value to 'GPUCommandBuffer'."); if (c.error) wrong.push(`[Invalid CommandBuffer "${c.label}"] is invalid`); if (c.submitted) wrong.push(`"${c.label}" was submitted before`); for (const op of c.ops) for (const t of opUses(op)) if (t.destroyed) wrong.push(`Destroyed ${t instanceof Texture ? 'texture' : t instanceof Buffer ? 'buffer' : 'thing'} "${nameOf(t)}" used in a submit (by "${c.label}")`); else if (t instanceof Buffer && t.mapState !== 'unmapped') wrong.push(`Buffer "${nameOf(t)}" used in submit while ${t.mapState}`); else if (t.film && t.expired) wrong.push(`Expired external texture used in a submit (by "${c.label}")`); }
            for (const c of list) c.submitted = true; submits.push({jobs:list.length, refused:wrong.length > 0});
            if (wrong.length > 0) { raise(`${wrong[0]}. While calling [Queue].Submit([${list.map(c => `"${c.label}"`).join(', ')}])`); for (const c of list) trace.push(`REFUSED "${c.label}" (${c.ops.map(o => o.kind).join()})`); return; }
            for (const c of list) for (const op of c.ops) trace.push(act[op.kind](op));
        },
        writeBuffer(buffer, offset, data, from = 0, size) {
            offset = range(offset, "writeBuffer' on 'GPUQueue"); from = range(from, "writeBuffer' on 'GPUQueue"); if (size !== undefined) size = range(size, "writeBuffer' on 'GPUQueue");
            const unit = data.BYTES_PER_ELEMENT ?? 1, all = data.byteLength / unit, count = size ?? all - from; if (count < 0 || from + count > all) throw new Error(`OperationError: Failed to execute 'writeBuffer' on 'GPUQueue': Write range does not fit in content (${from} + ${count} of ${all})`); if (count * unit % 4) throw new Error('OperationError: the size is no multiple of 4 bytes');
            if (buffer.destroyed || buffer.mapState !== 'unmapped') return raise(`writeBuffer: "${nameOf(buffer)}" is ${buffer.destroyed ? 'destroyed' : buffer.mapState}`); if (offset % 4 || offset + count * unit > buffer.size) return raise(`writeBuffer: ${offset} + ${count * unit} does not fit into "${nameOf(buffer)}" of ${buffer.size}`);
            buffer.bytes.set(bytesOf(data, from * unit, count * unit), offset); buffer.version++; gpu.written?.({buffer, offset, bytes:count * unit});
        },
        writeTexture(t, data, {offset = 0} = {}, s) { const p = place(t), size = extent(s); if (p.texture.destroyed) return raise(`writeTexture: "${nameOf(p.texture)}" is destroyed`); const token = mix('upload', ofBytes(bytesOf(data).subarray(offset)), p.x, p.y, size.width, size.height); for (let l = 0; l < size.depthOrArrayLayers; l++) p.texture.put(p.mip, p.z + l, token); },
        copyExternalImageToTexture({source, flipY}, t, s) { if (source.closed === true) throw new Error("InvalidStateError: Failed to execute 'copyExternalImageToTexture' on 'GPUQueue': the frame is closed"); const p = place(t), size = extent(s); if (p.texture.destroyed) return raise(`copyExternalImageToTexture: "${nameOf(p.texture)}" is destroyed`); p.texture.put(p.mip, p.z, mix('picture', source.look ? source.look() : source.picture ?? '', flipY, size.width, size.height)); },
        // (HTML in a canvas, Chrome 150 and later: two arguments)
        copyElementImageToTexture({source}, {destination, width, height}) { const p = place(destination); if (p.texture.destroyed) return raise(`copyElementImageToTexture: "${nameOf(p.texture)}" is destroyed`); p.texture.put(p.mip, p.z, mix('element', source.painted ?? '', width, height)); },
        onSubmittedWorkDone:() => new Promise(done => page.later(done)),
    };
    const pipeline = (d, kind) => { const bad = [d.vertex?.module, d.fragment?.module, d.compute?.module].some(m => m?.invalid), layouts = d.layout?.bindGroupLayouts; if (bad) raise(`[Invalid ShaderModule] is invalid. While validating pipeline "${d.label}"`); return {label:d.label ?? '', kind, invalid:bad, form:kind === 'render' ? formOf([...d.fragment?.targets ?? []].map(t => t?.format), d.depthStencil?.format, d.multisample?.count) : '', groups:layouts?.length, slots:d.vertex?.buffers?.length, getBindGroupLayout:() => ({entries:[]})}; };
    let lose; const device = {
        label:'', features:new Set(features), queue, lost:new Promise(done => { lose = info => done(info); }), onuncapturederror:null,
        limits:{maxUniformBufferBindingSize:65536, maxStorageBufferBindingSize:134217728, maxTextureDimension2D:16384, minUniformBufferOffsetAlignment:256, maxColorAttachments:8, maxComputeWorkgroupsPerDimension:65535, maxSampledTexturesPerShaderStage:16, maxStorageBuffersPerShaderStage:8},
        addEventListener(k, f) { listeners[k]?.push(f); }, removeEventListener(k, f) { if (listeners[k]) listeners[k] = listeners[k].filter(x => x !== f); },
        pushErrorScope(filter) { scopes.push({filter, error:null}); }, popErrorScope() { const s = scopes.pop(); if (!s) return Promise.reject(new Error('OperationError: no scope')); return new Promise(done => page.later(() => done(s.error))); },
        destroy() { device.gone = true; lose({reason:'destroyed', message:''}); },
        createBuffer:d => new Buffer(d), createTexture:d => new Texture(d), createQuerySet:d => new QuerySet(d), createSampler:d => ({sampler:{...d, label:''}}),
        createBindGroupLayout:({label, entries}) => ({label, entries:[...entries]}), createPipelineLayout:({bindGroupLayouts}) => ({bindGroupLayouts:[...bindGroupLayouts]}),
        createBindGroup({label, layout, entries}) { const kinds = new Map(); for (const e of layout?.entries ?? []) kinds.set(e.binding, e.buffer?.type === 'storage' || (e.storageTexture && e.storageTexture.access !== 'read-only') ? 'paints' : 'sees'); return {label, layout, kinds, entries:[...entries].map(e => ({binding:e.binding, resource:e.resource?.buffer ? {...e.resource} : e.resource}))}; },
        createShaderModule({label, code}) { const invalid = code.includes('this_is_no_wgsl'); if (invalid) raise(`Error while parsing WGSL of "${label}"`); return {label, code, invalid, getCompilationInfo:async () => ({messages:[]})}; },
        createRenderPipeline:d => pipeline(d, 'render'), createComputePipeline:d => pipeline(d, 'compute'),
        createRenderPipelineAsync:d => { const p = pipeline(d, 'render'); return new Promise((yes, no) => page.later(() => p.invalid ? no(new Error('GPUPipelineError')) : yes(p))); }, createComputePipelineAsync:d => { const p = pipeline(d, 'compute'); return new Promise((yes, no) => page.later(() => p.invalid ? no(new Error('GPUPipelineError')) : yes(p))); },
        createRenderBundleEncoder(d) { const encoder = {recorded:[], error:null}, p = Object.assign(new RenderBundleEncoder(), makePass(encoder, 'bundle', {...d, colorFormats:[...d.colorFormats]})); p.finish = () => { if (encoder.error) raise(`While finishing [RenderBundleEncoder]: ${encoder.error}`); return {recorded:encoder.recorded, error:encoder.error, form:p.form}; }; return p; },
        createCommandEncoder,
        importExternalTexture({source}) { const film = {film:true, token:mix('film', source.picture ?? ''), get expired() { return this.over || source.closed === true; }, over:false, end() { this.over = true; }}; if (source.isVideoFrame !== true) page.brief.add(film); return film; },
    };
    // (the calls of a real device stand on its prototype: none is there already as a property of its own)

    /** A canvas, on the page or not. What it shows is the token of its picture. */
    const canvas = (label = 'canvas', width = 64, height = 64) => {
        let current = null, shown = 'nothing', w = width, h = height, settings = null; const over = () => { current?.destroy(); current = null; };
        const self = {
            label, style:{}, isCanvas:true, addEventListener() {}, removeEventListener() {}, setAttribute() {}, hasAttribute:() => false, appendChild() {},
            get width() { return w; }, set width(n) { w = n; over(); shown = 'nothing'; }, get height() { return h; }, set height(n) { h = n; over(); shown = 'nothing'; },
            getContext:() => context, look:() => current ? current.token() : 'nothing', toDataURL:() => self.look(), toBlob(done) { const seen = self.look(); page.later(() => done(seen)); },
            transferToImageBitmap() { const picture = self.look(); over(); return {picture, width:w, height:h, close() {}}; }, present() { if (current) { shown = current.token(); over(); } }, get shown() { return shown; }, get current() { return current; },
        };
        const context = {canvas:self, configure(d) { settings = d; over(); }, unconfigure() { settings = null; over(); }, getCurrentTexture() { if (!settings) throw new Error('InvalidStateError: the context is not configured'); return current ??= new Texture({label, size:[w, h], format:settings.format, usage:settings.usage ?? 16}); }};
        page.canvases.add(self); return self;
    };
    /** A renderer of three on this card. */
    const renderer = async (T, options = {}) => {
        Object.defineProperty(globalThis.navigator, 'gpu', {configurable:true, value:{getPreferredCanvasFormat:() => 'bgra8unorm', requestAdapter:async () => ({features:new Set(features), limits:device.limits, info:{}, requestDevice:async () => device})}});
        const r = new T.WebGPURenderer({canvas:options.canvas ?? canvas(), device, antialias:false, ...options}); await page.until(r.init()); return r;
    };
    return Object.assign(gpu, {device, queue, canvas, renderer, raise, lose, Texture, Buffer, nameOf, tokenOf});
}
