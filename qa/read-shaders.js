// A real compiler reads every shader in a folder (see write-shaders.mjs) and says which it refuses. It is the one of Firefox, which is stricter
// at some places than the one of Chrome. Deno brings it along; a software adapter is enough, and nothing is drawn.
//
//   deno run --unstable-webgpu --no-config --allow-read qa/read-shaders.js <folder>
const adapter = await navigator.gpu.requestAdapter({forceFallbackAdapter:true}); if (!adapter) { console.log('no software adapter here: nothing was checked'); Deno.exit(2); }
const device = await adapter.requestDevice({requiredFeatures:[...adapter.features].filter(f => !/^mappable|^spirv/.test(f))}), [folder] = Deno.args; let good = 0, bad = 0;
for (const file of [...Deno.readDirSync(folder)].map(e => e.name).filter(n => n.endsWith('.wgsl')).sort()) {
    device.pushErrorScope('validation'); device.createShaderModule({code:Deno.readTextFileSync(`${folder}/${file}`)}); const error = await device.popErrorScope();
    if (!error) good++; else { bad++; console.log(`${file}\n${String(error.message).slice(0, 1200)}\n`); }
}
console.log(`${good} shaders are valid, ${bad} are not`); Deno.exit(bad ? 1 : 0);
