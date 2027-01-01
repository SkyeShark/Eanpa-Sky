// A graphics device that draws nothing and remembers everything: what every pass was given, at the
// moment it was handed over. With it the real renderer runs in node, and a test can ask whether the
// second of two passes in one frame got its own settings or those of the first.
//
//   const gpu = pretendGPU(), renderer = await gpu.renderer(THREE);
//   renderer.render(scene, camera);
//   gpu.draws;      // [{ pipeline, target, width, count, instances, buffers: [Float32Array ...], textures: [name ...] }]
//   gpu.faults;     // what a real one would refuse: a pipeline or a bundle in a pass of another form, something destroyed in
//                   // a submit, a pass that samples what it draws into. And a job that was written, and something it needs changed before it was handed over
// (what a browser would bring along)
globalThis.GPUTextureUsage ??= {COPY_SRC:1, COPY_DST:2, TEXTURE_BINDING:4, STORAGE_BINDING:8, RENDER_ATTACHMENT:16};
globalThis.GPUBufferUsage ??= {MAP_READ:1, MAP_WRITE:2, COPY_SRC:4, COPY_DST:8, INDEX:16, VERTEX:32, UNIFORM:64, STORAGE:128, INDIRECT:256, QUERY_RESOLVE:512};
globalThis.GPUMapMode ??= {READ:1, WRITE:2};
globalThis.GPUColorWrite ??= {RED:1, GREEN:2, BLUE:4, ALPHA:8, ALL:15};
globalThis.GPUShaderStage ??= {VERTEX:1, FRAGMENT:2, COMPUTE:4};
globalThis.GPURenderBundleEncoder ??= class {};
const later = value => new Proxy({}, {get:(_, key) => key === 'then' ? undefined : value[key] ?? (() => undefined)});

export function pretendGPU() {
    const draws = [], open = [], faults = [], fault = (text) => { if (!faults.includes(text)) faults.push(text); };
    let serial = 0;
    const formOf = (colours, depth, samples) => `${[...colours].map(c => c ?? '-').join('+')} | ${depth ?? '-'} | x${samples ?? 1}`;
    const buffer = ({size, label = ''}) => { const bytes = new ArrayBuffer(size); return {label, size, bytes, getMappedRange:() => bytes, unmap() {}, destroy() { this.destroyed = true; }, mapAsync:async () => {}}; };
    const texture = ({label = '', size, format, ...rest}) => {
        const [width, height = 1] = Array.isArray(size) ? size : [size.width, size.height ?? 1];
        const self = {label, width, height, format, ...rest, id:++serial, destroy() { self.destroyed = true; }, createView:(d = {}) => ({texture:self, ...d})};
        return self;
    };
    const needs = ({groups, vertices}) => [...groups.flatMap(g => g?.entries ?? []).map(e => e.resource?.texture ?? e.resource?.buffer), ...vertices].filter(Boolean);
    const pass = (descriptor, list = open) => {
        const state = {groups:[], pipeline:null, vertices:[]}, own = [...[...descriptor.colorAttachments ?? []].map(c => c?.view?.texture), descriptor.depthStencilAttachment?.view?.texture].filter(Boolean), [target] = own, depth = descriptor.depthStencilAttachment?.view?.texture;
        const form = descriptor.colorFormats ? formOf(descriptor.colorFormats, descriptor.depthStencilFormat, descriptor.sampleCount) : formOf(own.filter(t => t !== depth).map(t => t.format), depth?.format, target?.sampleCount);
        for (const t of own) if (t.destroyed) fault(`a pass draws into "${t.label}", which is destroyed`);
        const sees = (groups) => { for (const e of groups.flatMap(g => g?.entries ?? [])) if (own.includes(e.resource?.texture) && e.resource.baseMipLevel === undefined) fault(`a pass samples "${e.resource.texture.label}", into which it draws`); };
        const draw = (count, instances = 1) => sees(state.groups.slice(0, state.pipeline?.groups)) ?? list.push({pipeline:state.pipeline?.label ?? '', target:target?.label ?? '', width:target?.width, height:target?.height, count, instances, viewport:state.viewport,
            // (only what the pipeline asks for: in the slots behind may still be what an earlier draw has left there)
            groups:state.groups.slice(0, state.pipeline?.groups), vertices:state.vertices.slice(0, state.pipeline?.slots)});
        return {form, setPipeline(p) { if (p.form && p.form !== form) fault(`a pipeline for ${p.form} in a pass of ${form}`); state.pipeline = p; }, setBindGroup(i, g) { state.groups[i] = g; }, setVertexBuffer(i, b) { state.vertices[i] = b; }, setIndexBuffer() {}, setViewport(...v) { state.viewport = v; }, setScissorRect() {},
            setStencilReference() {}, setBlendConstant() {}, pushDebugGroup() {}, popDebugGroup() {}, beginOcclusionQuery() {}, endOcclusionQuery() {}, end() {},
            // (a recording draws into whatever pass it is replayed in, and the pass has forgotten its settings afterwards)
            executeBundles(bundles) { for (const b of bundles) { if (b.form !== form) fault(`a bundle for ${b.form} in a pass of ${form}`); for (const d of b.recorded) sees(d.groups); } for (const {recorded} of bundles) for (const d of recorded) list.push({...d, target:target?.label ?? '', width:target?.width, height:target?.height, viewport:state.viewport, replayed:true}); Object.assign(state, {groups:[], pipeline:null, vertices:[]}); },
            draw:(n, i) => draw(n, i), drawIndexed:(n, i) => draw(n, i), dispatchWorkgroups() {}};
    };
    const pipeline = d => ({label:d.label, form:formOf([...d.fragment?.targets ?? []].map(t => t?.format), d.depthStencil?.format, d.multisample?.count), groups:d.layout?.bindGroupLayouts?.length, slots:d.vertex?.buffers?.length, getBindGroupLayout:() => ({})});
    const queue = {
        writeBuffer(target, offset, data, from = 0, count) {
            target.version = (target.version ?? 0) + 1;
            const unit = data.BYTES_PER_ELEMENT ?? 1, start = (data.byteOffset ?? 0) + from * unit, length = count === undefined ? data.byteLength - from * unit : count * unit;
            new Uint8Array(target.bytes).set(new Uint8Array(data.buffer ?? data, start, Math.min(length, target.size - offset)), offset);
        },
        // Here a pass sees its settings: as they are now, not as they were when it was described.
        submit(list) {
            for (const {commands} of list) for (const c of commands) needs(c).forEach((thing, i) => { if (thing.version !== c.meant[i]) fault(`"${thing.label}" was written again before the job that draws "${c.pipeline}" into "${c.target}" was handed over`); });
            for (const {commands} of list) for (const {groups, vertices, ...draw} of commands) for (const thing of [...groups.flatMap(g => g.entries).map(e => e.resource?.texture ?? e.resource?.buffer), ...vertices]) if (thing?.destroyed) fault(`"${thing.label}" is destroyed, and a draw${draw.replayed ? ' that is replayed' : ''} into "${draw.target}" needs it`);
            for (const {commands} of list) for (const {groups, vertices, meant, ...draw} of commands) draws.push({...draw,
                textures:groups.flatMap(g => g.entries).map(e => e.resource?.texture?.label).filter(Boolean),
                buffers:groups.flatMap(g => g.entries).map(e => e.resource?.buffer).filter(Boolean).map(b => new Float32Array(b.bytes.slice(0, b.size & ~3))),
                vertices:vertices.filter(Boolean).map(b => new Float32Array(b.bytes.slice(0, b.size & ~3)))});
        },
        writeTexture({texture:t}) { t.version = (t.version ?? 0) + 1; }, copyExternalImageToTexture(_, {texture:t}) { t.version = (t.version ?? 0) + 1; }, onSubmittedWorkDone:async () => {},
    };
    const names = ['core-features-and-limits', 'float32-filterable', 'depth32float-stencil8', 'texture-compression-bc', 'rg11b10ufloat-renderable'];
    const device = {
        features:new Set(names), limits:{maxUniformBufferBindingSize:65536, maxStorageBufferBindingSize:134217728, maxTextureDimension2D:16384, minUniformBufferOffsetAlignment:256, maxColorAttachments:8},
        lost:new Promise(() => {}), queue, addEventListener() {}, removeEventListener() {}, pushErrorScope() {}, popErrorScope:async () => null, destroy() {},
        createBuffer:buffer, createTexture:texture, importExternalTexture:() => ({label:'film'}), createSampler:d => ({...d}), createBindGroupLayout:d => ({...d}), createPipelineLayout:d => ({...d}), createBindGroup:({entries, ...d}) => ({...d, entries:[...entries]}),
        createShaderModule:d => ({...d, getCompilationInfo:async () => ({messages:[]})}), createRenderPipeline:pipeline, createRenderPipelineAsync:async d => pipeline(d),
        createComputePipeline:d => ({label:d.label}), createComputePipelineAsync:async d => ({label:d.label}), createQuerySet:() => later({}), createRenderBundleEncoder:d => { const recorded = [], p = pass({...d, colorFormats:[...d.colorFormats]}, recorded); for (const no of ['setBlendConstant', 'setStencilReference', 'setViewport', 'setScissorRect', 'beginOcclusionQuery', 'endOcclusionQuery', 'executeBundles', 'end']) delete p[no]; p.finish = () => ({recorded, form:p.form}); return p; },
        createCommandEncoder() {
            const from = open.length;
            return {beginRenderPass:pass, beginComputePass:() => pass({}), copyTextureToBuffer() {}, copyBufferToBuffer() {}, copyBufferToTexture() {}, copyTextureToTexture() {}, clearBuffer() {}, resolveQuerySet() {}, writeTimestamp() {},
                finish:() => ({commands:open.splice(from).map(c => Object.assign(c, {meant:needs(c).map(thing => thing.version)}))})};
        },
    };
    // (jobs may wait to be handed over together: whoever looks sees all that were written so far)
    return {device, get draws() { queue.submit([]); return draws; }, get faults() { queue.submit([]); return faults; },
        async renderer(T, options = {}) {
            const canvas = {style:{}, width:64, height:64, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getContext:() => ({configure() {}, unconfigure() {}, getCurrentTexture:() => texture({label:'canvas', size:[64, 64], format:'bgra8unorm'})})};
            const kept = globalThis.navigator?.gpu;
            Object.defineProperty(globalThis.navigator, 'gpu', {configurable:true, value:{getPreferredCanvasFormat:() => 'bgra8unorm', requestAdapter:async () => ({features:new Set(names), limits:device.limits, info:{}, requestDevice:async () => device})}});
            const renderer = new T.WebGPURenderer({canvas, device, antialias:false, ...options});
            await renderer.init();
            if (kept) Object.defineProperty(globalThis.navigator, 'gpu', {configurable:true, value:kept});
            return renderer;
        }};
}
