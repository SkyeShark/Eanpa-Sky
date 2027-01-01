// A graphics device that draws nothing and remembers everything: what every pass was given, at the
// moment it was handed over. With it the real renderer runs in node, and a test can ask whether the
// second of two passes in one frame got its own settings or those of the first.
//
//   const gpu = pretendGPU(), renderer = await gpu.renderer(THREE);
//   renderer.render(scene, camera);
//   gpu.draws;      // [{ pipeline, target, width, count, instances, buffers: [Float32Array ...], textures: [name ...] }]
// (what a browser would bring along)
globalThis.GPUTextureUsage ??= {COPY_SRC:1, COPY_DST:2, TEXTURE_BINDING:4, STORAGE_BINDING:8, RENDER_ATTACHMENT:16};
globalThis.GPUBufferUsage ??= {MAP_READ:1, MAP_WRITE:2, COPY_SRC:4, COPY_DST:8, INDEX:16, VERTEX:32, UNIFORM:64, STORAGE:128, INDIRECT:256, QUERY_RESOLVE:512};
globalThis.GPUMapMode ??= {READ:1, WRITE:2};
globalThis.GPUColorWrite ??= {RED:1, GREEN:2, BLUE:4, ALPHA:8, ALL:15};
globalThis.GPUShaderStage ??= {VERTEX:1, FRAGMENT:2, COMPUTE:4};
globalThis.GPURenderBundleEncoder ??= class {};
const later = value => new Proxy({}, {get:(_, key) => key === 'then' ? undefined : value[key] ?? (() => undefined)});

export function pretendGPU() {
    const draws = [], open = [];
    let serial = 0;
    const buffer = ({size, label = ''}) => { const bytes = new ArrayBuffer(size); return {label, size, bytes, getMappedRange:() => bytes, unmap() {}, destroy() {}, mapAsync:async () => {}}; };
    const texture = ({label = '', size, format, ...rest}) => {
        const [width, height = 1] = Array.isArray(size) ? size : [size.width, size.height ?? 1];
        const self = {label, width, height, format, ...rest, id:++serial, destroy() {}, createView:(d = {}) => ({texture:self, ...d})};
        return self;
    };
    const pass = (descriptor, list = open) => {
        const state = {groups:[], pipeline:null, vertices:[]}, target = [...descriptor.colorAttachments ?? []][0]?.view?.texture ?? descriptor.depthStencilAttachment?.view?.texture;
        const draw = (count, instances = 1) => list.push({pipeline:state.pipeline?.label ?? '', target:target?.label ?? '', width:target?.width, height:target?.height, count, instances, viewport:state.viewport,
            // (only what the pipeline asks for: in the slots behind may still be what an earlier draw has left there)
            groups:state.groups.slice(0, state.pipeline?.groups), vertices:state.vertices.slice(0, state.pipeline?.slots)});
        return {setPipeline(p) { state.pipeline = p; }, setBindGroup(i, g) { state.groups[i] = g; }, setVertexBuffer(i, b) { state.vertices[i] = b; }, setIndexBuffer() {}, setViewport(...v) { state.viewport = v; }, setScissorRect() {},
            setStencilReference() {}, setBlendConstant() {}, pushDebugGroup() {}, popDebugGroup() {}, beginOcclusionQuery() {}, endOcclusionQuery() {}, end() {},
            // (a recording draws into whatever pass it is replayed in, and the pass has forgotten its settings afterwards)
            executeBundles(bundles) { for (const {recorded} of bundles) for (const d of recorded) list.push({...d, target:target?.label ?? '', width:target?.width, height:target?.height, viewport:state.viewport, replayed:true}); Object.assign(state, {groups:[], pipeline:null, vertices:[]}); },
            draw:(n, i) => draw(n, i), drawIndexed:(n, i) => draw(n, i), dispatchWorkgroups() {}};
    };
    const pipeline = d => ({label:d.label, groups:d.layout?.bindGroupLayouts?.length, slots:d.vertex?.buffers?.length, getBindGroupLayout:() => ({})});
    const queue = {
        writeBuffer(target, offset, data, from = 0, count) {
            const unit = data.BYTES_PER_ELEMENT ?? 1, start = (data.byteOffset ?? 0) + from * unit, length = count === undefined ? data.byteLength - from * unit : count * unit;
            new Uint8Array(target.bytes).set(new Uint8Array(data.buffer ?? data, start, Math.min(length, target.size - offset)), offset);
        },
        // Here a pass sees its settings: as they are now, not as they were when it was described.
        submit(list) {
            for (const {commands} of list) for (const {groups, vertices, ...draw} of commands) draws.push({...draw,
                textures:groups.flatMap(g => g.entries).map(e => e.resource?.texture?.label).filter(Boolean),
                buffers:groups.flatMap(g => g.entries).map(e => e.resource?.buffer).filter(Boolean).map(b => new Float32Array(b.bytes.slice(0, b.size & ~3))),
                vertices:vertices.filter(Boolean).map(b => new Float32Array(b.bytes.slice(0, b.size & ~3)))});
        },
        writeTexture() {}, copyExternalImageToTexture() {}, onSubmittedWorkDone:async () => {},
    };
    const names = ['core-features-and-limits', 'float32-filterable', 'depth32float-stencil8', 'texture-compression-bc', 'rg11b10ufloat-renderable'];
    const device = {
        features:new Set(names), limits:{maxUniformBufferBindingSize:65536, maxStorageBufferBindingSize:134217728, maxTextureDimension2D:16384, minUniformBufferOffsetAlignment:256, maxColorAttachments:8},
        lost:new Promise(() => {}), queue, addEventListener() {}, removeEventListener() {}, pushErrorScope() {}, popErrorScope:async () => null, destroy() {},
        createBuffer:buffer, createTexture:texture, createSampler:d => ({...d}), createBindGroupLayout:d => ({...d}), createPipelineLayout:d => ({...d}), createBindGroup:({entries, ...d}) => ({...d, entries:[...entries]}),
        createShaderModule:d => ({...d, getCompilationInfo:async () => ({messages:[]})}), createRenderPipeline:pipeline, createRenderPipelineAsync:async d => pipeline(d),
        createComputePipeline:d => ({label:d.label}), createComputePipelineAsync:async d => ({label:d.label}), createQuerySet:() => later({}), createRenderBundleEncoder:() => { const recorded = [], p = pass({}, recorded); delete p.setBlendConstant; delete p.setStencilReference; p.finish = () => ({recorded}); return p; },
        createCommandEncoder() {
            const from = open.length;
            return {beginRenderPass:pass, beginComputePass:() => pass({}), copyTextureToBuffer() {}, copyBufferToBuffer() {}, copyBufferToTexture() {}, copyTextureToTexture() {}, clearBuffer() {}, resolveQuerySet() {}, writeTimestamp() {},
                finish:() => ({commands:open.splice(from)})};
        },
    };
    return {device, draws,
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
