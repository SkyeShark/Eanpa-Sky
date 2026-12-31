// The device that draws nothing (pretend-gpu.mjs), but as strict as a browser about the buffers of a draw: WebGPU refuses a whole pass, and with it the picture,
// when one of them is empty, thrown away, or holds fewer numbers than there are instances.
//
//   const gpu = strictGPU(), renderer = await gpu.renderer(T); ...; gpu.refused    // ['pipeline: slot 2 holds 1200 bytes, 700 instances need 2800', ...]
import {pretendGPU} from './pretend-gpu.mjs';

export function strictGPU() {
    const gpu = pretendGPU(), {device} = gpu, refused = [], buffer = device.createBuffer, encoder = device.createCommandEncoder;
    device.createBuffer = d => { const b = buffer(d); b.destroy = () => { b.gone = true; }; return b; };
    for (const k of ['createRenderPipeline', 'createRenderPipelineAsync']) { const make = device[k]; device[k] = d => { const buffers = [...d.vertex.buffers ?? []], p = make(d), add = q => Object.assign(q, {buffers}); return p.then ? p.then(add) : add(p); }; }
    device.createCommandEncoder = (...a) => {
        const e = encoder(...a), begin = e.beginRenderPass;
        e.beginRenderPass = d => {
            const p = begin(d), held = [], {setPipeline, setVertexBuffer, draw, drawIndexed} = p; let pipeline = null;
            const ask = (instances = 1) => pipeline.buffers.forEach((b, i) => { const it = held[i], need = b.arrayStride * instances; if (!it) refused.push(`${pipeline.label}: slot ${i} is empty`); else if (it.gone) refused.push(`${pipeline.label}: slot ${i} was thrown away`); else if (b.stepMode === 'instance' && it.size < need) refused.push(`${pipeline.label}: slot ${i} holds ${it.size} bytes, ${instances} instances need ${need}`); });
            return Object.assign(p, {setPipeline(q) { pipeline = q; setPipeline(q); }, setVertexBuffer(i, b) { held[i] = b; if (b) setVertexBuffer(i, b); }, draw(n, i) { ask(i); draw(n, i); }, drawIndexed(n, i) { ask(i); drawIndexed(n, i); }});
        }; return e;
    };
    return Object.assign(gpu, {refused});
}
