// How other people use three.js, beside what the sample scene does: forty programs of hosts, each run with its jobs handed over together and each by itself. The card must be told the same, and
// whoever looks must see the same (tests/fixtures/host-programs.mjs). What a job needs may not change, go or come to an end before it is handed over.
import {T, assert, difference, load, page, same, strictGPU, test, three, world} from './fixtures/host-programs.mjs';

// Headsets, several canvases, workers, films, hidden tabs, a host's own draws, faults in the middle, devices that go
{
    const headset = w => () => { const t = w.device.createTexture({label:'eyes', size:[64, 64, 2], format:'rgba16float', usage:16}); w.page.brief.add({end() { w.seen.push(['eyes', t.token(0, 0), t.token(0, 1)]); t.destroyed = true; }}); return t; };
    const sun = w => { const {T, renderer} = w, s = new T.DirectionalLight(0xffffff, 2); renderer.shadowMap.enabled = true; s.castShadow = true; s.shadow.mapSize.set(16, 16); s.position.set(3, 8, 3); return [s, s.target]; }, move = (camera, x) => { camera.position.x = x; camera.updateMatrixWorld(true); };

    same('a headset: each eye straight into its layer, with a shadow and passes of other kinds between', async w => {
        const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), map = w.into('map'), eyes = headset(w), target = w.into('headset', {depth:2}), box = w.mesh(w.box(), w.lit('box')); target.texture.isArrayTexture = true; box.castShadow = box.receiveShadow = true; scene.add(box, ...sun(w));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { renderer.backend.setXRRenderTargetTextures(target, eyes()); box.rotation.y = i; box.updateMatrixWorld(true); w.look(map, scene, camera); for (const eye of [0, 1]) { move(camera, eye); renderer.setRenderTarget(target, eye); renderer.render(scene, camera); } renderer.setRenderTarget(null); w.look(map, scene, camera); });
    });
    same('a headset as the output of the renderer, with an array camera and tone mapping', async w => {
        const {T, renderer} = w, scene = new T.Scene(), eyes = headset(w), target = w.into('headset', {depth:2, useArrayDepthTexture:true}), head = new T.ArrayCamera([0, 1].map(i => Object.assign(w.eye(i), {viewport:new T.Vector4(0, 0, 64, 64)}))); target.texture.isArrayTexture = true; scene.add(w.mesh(w.box(), w.lit('box')), new T.HemisphereLight()); renderer.toneMapping = T.ACESFilmicToneMapping; head.position.set(0, 2, 12); head.updateMatrixWorld(true);
        for (let i = 0; i < 4; i++) await w.page.frame(() => { renderer.backend.setXRRenderTargetTextures(target, eyes()); renderer.setOutputRenderTarget(target); head.cameras[0].position.y = i; head.cameras[0].updateMatrixWorld(true); renderer.render(scene, head); renderer.setOutputRenderTarget(null); });
    });
    same('three canvases of one renderer, four samples, each looked at right after its picture', async w => {
        const {T, renderer, gpu} = w, scene = new T.Scene(), camera = w.eye(), own = renderer.getCanvasTarget(), all = [1, 2].map(i => { const c = new T.CanvasTarget(gpu.canvas(`canvas ${i}`)); c.setSize(32 * i, 32, false); return c; }); scene.add(w.mesh(w.box(), w.lit('box')), new T.HemisphereLight());
        for (let i = 0; i < 4; i++) await w.page.frame(() => { renderer.outputColorSpace = i % 2 ? T.LinearSRGBColorSpace : T.SRGBColorSpace; for (const [k, c] of [own, ...all].entries()) { renderer.setCanvasTarget(c); move(camera, k + i); renderer.render(scene, camera); w.seen.push(c.domElement.toDataURL()); } renderer.setCanvasTarget(own); }); w.seen.push(all.map(c => c.domElement.shown));
    }, {options:{antialias:true}});
    same('the canvas of a worker: transferToImageBitmap() after each picture, and the canvas gets another size right after one', async w => {
        const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'), sheet = new T.Scene(); scene.add(w.mesh(w.box(), w.plain('box'))); sheet.add(w.mesh(w.box(), w.plain('sheet', {colorNode:T.texture(a.texture, T.uv())})));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { move(camera, i); w.look(a, scene, camera); renderer.render(sheet, camera); w.seen.push(renderer.domElement.transferToImageBitmap().picture); renderer.render(sheet, camera); if (i === 2) renderer.setSize(80, 80); w.look(a, scene, camera); });
    });
    same('the canvas of a renderer on another device is shown as a CanvasTexture', async w => {
        const {T, renderer} = w, first = strictGPU({name:'the other'}), other = await first.renderer(T, {canvas:first.canvas('of the other')}), inside = new T.Scene(), scene = new T.Scene(), camera = w.eye(), turn = T.uniform(0), picture = Object.assign(new T.CanvasTexture(other.domElement), {colorSpace:T.SRGBColorSpace, name:'screen of the other'}); other.backend.jobs.together = w.jobs.together;
        inside.add(w.mesh(w.box(), w.plain('inside', {colorNode:turn.toVec3()}))); scene.add(w.mesh(w.box(), w.plain('outside', {map:picture}))); for (let i = 0; i < 3; i++) await w.page.frame(() => { turn.value = i; other.render(inside, camera); picture.needsUpdate = true; renderer.render(scene, camera); w.seen.push(renderer.domElement.toDataURL()); });
    });
    same('a VideoFrame that is closed as soon as a target shows it', async w => {
        const {T} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'), film = Object.assign(new T.VideoFrameTexture(), {colorSpace:T.SRGBColorSpace, name:'film'}), frame = n => ({picture:n, width:8, height:8, close() { this.closed = true; }}); film.setFrame(frame(0)); scene.add(w.mesh(w.box(), w.plain('film', {map:film})));
        for (let i = 1; i < 4; i++) await w.page.frame(() => { const f = frame(i); film.setFrame(f); w.look(a, scene, camera); f.close(); w.look(a, scene, camera); });
    });
    same('a hidden tab, in which timers stand still: whoever asks for pixels, lists or the end of the work still gets them', async w => {
        const {T, renderer, page, device} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'), list = new T.StorageBufferAttribute(new Float32Array(16), 4), node = T.storage(list, 'vec4', 4), step = T.Fn(() => { const e = node.element(T.instanceIndex); e.assign(e.add(1)); })().compute(4); scene.add(w.mesh(w.box(), w.plain('box'))); page.throttled = true;
        for (let i = 0; i < 4; i++) await page.frame(() => { move(camera, i); w.look(a, scene, camera); renderer.compute(step); if (i === 1) renderer.readRenderTargetPixelsAsync(a, 0, 0, 4, 4).then(p => w.seen.push(['pixels', [...new Uint8Array(p.buffer).slice(0, 8)]])); if (i === 2) renderer.getArrayBufferAsync(list).then(b => w.seen.push(['list', [...new Uint8Array(b).slice(0, 8)]])); if (i === 3) device.queue.onSubmittedWorkDone().then(() => w.seen.push(['done', w.token(a)])); }); await page.frame(); page.throttled = false;
    });
    same('a host who adds draws of his own to a pass of three, with a list of values that he writes before each', async w => {
        const {T, renderer, device} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'), b = w.into('b'), layout = device.createBindGroupLayout({entries:[{binding:0, visibility:3, buffer:{}}]}), values = device.createBuffer({label:'of the host', size:16, usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}), group = device.createBindGroup({layout, entries:[{binding:0, resource:{buffer:values}}]}), module = device.createShaderModule({label:'of the host', code:''});
        const pipeline = device.createRenderPipeline({label:'of the host', layout:device.createPipelineLayout({bindGroupLayouts:[layout]}), vertex:{module, buffers:[]}, fragment:{module, targets:[{format:'rgba16float'}]}, depthStencil:{format:'depth24plus'}, multisample:{count:1}}); let n = 0; const mark = w.mesh(w.box(), w.plain('mark')); scene.add(mark, w.mesh(w.box(1), w.plain('box'), 3));
        mark.onAfterRender = () => { const {currentPass, currentSets} = renderer.backend.get(renderer._currentRenderContext); device.queue.writeBuffer(values, 0, new Float32Array([++n, 0, 0, 1])); currentPass.setPipeline(pipeline); currentPass.setBindGroup(0, group); currentPass.draw(3); Object.assign(currentSets, {attributes:{}, bindingGroups:[], pipeline:null, index:null}); }; for (let i = 0; i < 3; i++) await w.page.frame(() => { w.look(a, scene, camera); w.look(b, scene, camera); });
    });
    same('a render that throws half way, in the middle of a shadow as well, and the host goes on', async w => {
        const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'), b = w.into('b'), tint = T.uniform(0), box = w.mesh(w.box(), w.lit('box', {emissiveNode:tint.toVec3()})), bad = w.mesh(w.box(1), w.lit('bad'), 3, 0, -3); let when = ''; for (const m of [box, bad]) m.castShadow = m.receiveShadow = true; scene.add(box, bad, ...sun(w));
        bad.onBeforeRender = () => { if (when === 'picture') { when = ''; throw new Error('of the host'); } }; bad.onBeforeShadow = () => { if (when === 'shadow') { when = ''; throw new Error('of the host'); } };
        const look = target => { const depth = renderer._callDepth; try { w.look(target, scene, camera); } catch (e) { if (e.message !== 'of the host') throw e; w.seen.push('it fell'); Object.assign(renderer, {_currentRenderContext:null, _currentRenderObjectFunction:null, _callDepth:depth}); renderer._handleObjectFunction = renderer._renderObjectDirect; renderer.setRenderTarget(null); renderer.setMRT(null); scene.overrideMaterial = null; } };
        for (let i = 0; i < 8; i++) await w.page.frame(() => { renderer._nodes.nodeFrame.update(); when = ['', 'picture', '', 'shadow', '', 'picture', '', ''][i]; for (const [k, target] of [b, a, b, a].entries()) { tint.value = i / 8 + k / 64; look(target); } });
    }, {valid:false, also:(a, b, t) => t.diagnostic(`(it fell ${a.seen.length} times with, ${b.seen.length} times without)`)});
    same('the renderer is disposed while jobs wait', async w => { const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'), b = w.into('b', {samples:4}); scene.add(w.mesh(w.box(), w.lit('box')), new T.HemisphereLight()); for (const x of [0, 3]) await w.page.frame(() => { move(camera, x); w.look(a, scene, camera); w.look(b, scene, camera); if (x) renderer.dispose(); }); });
    same('the device is destroyed while jobs wait, and the host goes on', async w => { const {T} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'); scene.add(w.mesh(w.box(), w.plain('box'))); await w.page.frame(() => w.look(a, scene, camera)); await w.page.frame(() => { w.look(a, scene, camera); w.device.destroy(); w.look(a, scene, camera); }); await w.page.frame(() => w.look(a, scene, camera)); });
    same('the device is lost by itself while jobs wait: nothing stays in the queue', async w => { const {T} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'); scene.add(w.mesh(w.box(), w.plain('box'))); await w.page.frame(() => w.look(a, scene, camera)); await w.page.frame(() => { w.look(a, scene, camera); w.gpu.lose({reason:'unknown', message:'gone'}); }); await w.page.frame(() => w.look(a, scene, camera)); w.seen.push(w.jobs.waiting.length); });
    same('clear() on the screen with the colours as three has them by default (a pass for tone mapping and colours follows), looked at right after', async w => { const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(); scene.add(w.mesh(w.box(), w.plain('box'))); await w.page.frame(() => { renderer.render(scene, camera); renderer.setClearColor(0xff0000, 1); renderer.clear(); w.seen.push(renderer.domElement.toDataURL()); renderer.setSize(99, 99); }); });
    same('an await in the middle of a frame, before and after the picture on the screen', async w => { const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'); scene.add(w.mesh(w.box(), w.plain('box'))); for (let i = 0; i < 3; i++) await w.page.frame(async () => { move(camera, i); w.look(a, scene, camera); await null; renderer.render(scene, camera); await null; move(camera, i + 9); w.look(a, scene, camera); w.seen.push(renderer.domElement.toDataURL()); }); });
    same('more passes than there is room for time stamps (two thousand and forty-eight), and the times are asked for', async w => { const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), a = w.into('a'), b = w.into('b'); scene.add(w.mesh(w.box(), w.plain('box'))); for (let i = 0; i < 4; i++) await w.page.frame(() => { for (let k = 0; k < 300; k++) { if (k % 50 === 0) move(camera, k / 50); w.look(k % 2 ? a : b, scene, camera); } if (i === 2) renderer.resolveTimestampsAsync('render').then(t => w.seen.push(['times', t])); }); }, {options:{trackTimestamp:true}});
    same('lights of the surroundings: a picture of the sky is made into one (PMREM), a cube camera, and the scene that shows both', async w => { const {T, renderer} = w, sky = new T.Scene(), scene = new T.Scene(), camera = w.eye(), a = w.into('a'), pmrem = new T.PMREMGenerator(renderer), cube = new T.CubeCamera(0.1, 50, new T.CubeRenderTarget(16, {type:T.HalfFloatType, generateMipmaps:true, minFilter:T.LinearMipmapLinearFilter})), hue = T.uniform(0); sky.add(w.mesh(w.box(), w.plain('cloud', {colorNode:hue.toVec3()}))); scene.add(w.mesh(w.box(), w.lit('chrome', {metalness:1, roughness:0.2})), w.mesh(w.box(1), w.plain('ball', {colorNode:T.cubeTexture(cube.renderTarget.texture)}), 3)); let old = null;
        for (let i = 0; i < 4; i++) await w.page.frame(() => { hue.value = i / 4; const t = pmrem.fromScene(sky, 0, 0.1, 50, {size:16}); scene.environment = t.texture; old?.dispose(); old = t; cube.update(renderer, sky); w.look(a, scene, camera); hue.value = i / 4 + 1 / 8; cube.update(renderer, sky); renderer.render(scene, camera); w.seen.push(renderer.domElement.toDataURL()); }); });
}

// What a bundle group uses is not noted: a pass that replays one does not wait
{
    const from = (run, target, name) => run.w.gpu.draws.filter(d => d.target === target && d.pipeline === name).slice(-1).map(d => d.buffers.map(b => [...b]).filter(b => b.length >= 32).flatMap(b => b.map((v, i) => [v, b[i + 1]]).filter(([x, y]) => y === -2 && x <= 0).map(([x]) => -x)))[0]?.[0];

    same('a map of other things, then two views of a yard whose walls are in a bundle group, with one camera', async w => {
        const {T} = w, yard = new T.Scene(), others = new T.Scene(), walls = new T.BundleGroup(), camera = w.eye(), [map, left, right] = ['map', 'left', 'right'].map(n => w.into(n));
        walls.add(w.mesh(w.box(), w.lit('wall'))); yard.add(new T.DirectionalLight(0xffffff, 2), walls, w.mesh(w.box(1), w.plain('ball'), 3)); others.add(w.mesh(w.box(), w.plain('dot')));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { w.look(map, others, camera); for (const [x, view] of [[0, left], [9, right]]) { camera.position.x = x; camera.updateMatrixWorld(true); w.look(view, yard, camera); } });
    }, {also:(a, b, t) => { t.diagnostic(`the wall in the left view is drawn from x = ${from(a, 'left', 'wall')} with jobs.together, from x = ${from(b, 'left', 'wall')} without; the ball beside it from x = ${from(a, 'left', 'dot') ?? from(a, 'left', 'ball')}`); }});

    same('one camera that stands still: a lamp in the bundle group shines otherwise in each view, and a flag beside it is uploaded in the middle of the pass', async w => {
        const {T} = w, yard = new T.Scene(), others = new T.Scene(), walls = new T.BundleGroup(), camera = w.eye(), [map, left, right] = ['map', 'left', 'right'].map(n => w.into(n)), glow = T.uniform(0), lamp = w.mesh(w.box(), w.lit('lamp', {emissiveNode:glow.toVec3()})), flag = w.mesh(w.box(1), w.lit('flag'), 3);
        walls.add(lamp); yard.add(new T.DirectionalLight(0xffffff, 2), walls, flag); others.add(w.mesh(w.box(), w.plain('dot')));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { w.look(map, others, camera); for (const [k, view] of [left, right].entries()) { glow.value = (i * 2 + k + 1) / 16; const {position} = flag.geometry.attributes; position.array[1] = i + k; position.needsUpdate = true; w.look(view, yard, camera); } });
    });
}

// The card refuses a shader. three.js makes each pipeline in a scope for faults, and never draws again what has one in there: nothing that was written before may be handed over in it
{
    const broken = T => T.wgslFn('fn bad() -> vec3f { return this_is_no_wgsl; }')();   // (one of many shaders that this browser or driver does not take)

    same('the simplest page: one scene on the screen, and one of its materials has a shader that the browser refuses', async w => {
        const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(); scene.add(w.mesh(w.box(), w.plain('house')), w.mesh(w.box(1), w.plain('broken', {colorNode:broken(T)}), 3));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { renderer.render(scene, camera); w.seen.push(renderer.domElement.toDataURL()); });
    }, {valid:false, also:(a, b, t) => { for (const [n, x] of [['with', a], ['without', b]]) t.diagnostic(`${n}: of four pictures on the screen ${x.seen.filter(s => s !== '0').length} show something; three has given up for good: ${x.said.filter(s => /pipeline creation/.test(s)).map(s => /\(renderPipeline_([^)]*?)_\d+\)/.exec(s)[1]).join(' and ')}`); }});

    same('a map with the broken thing, then the picture itself: the hero is no longer drawn', async w => {
        const {T} = w, land = new T.Scene(), stage = new T.Scene(), camera = w.eye(), map = w.into('map'), view = w.into('view'); land.add(w.mesh(w.box(), w.plain('ground')), w.mesh(w.box(1), w.plain('broken', {colorNode:broken(T)}), 3)); stage.add(w.mesh(w.box(), w.plain('hero', {colorNode:T.vec3(1, 0.5, 0)})));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { w.look(map, land, camera); w.look(view, stage, camera); }); w.seen.push(w.token(view));
    }, {valid:false});

    same('a host who asks for faults of his own work hears of one of three\'s', async w => {
        const {T} = w, land = new T.Scene(), camera = w.eye(), map = w.into('map'); land.add(w.mesh(w.box(), w.plain('broken', {colorNode:broken(T)})));
        await w.page.frame(() => { w.look(map, land, camera); w.device.pushErrorScope('validation'); w.device.createBuffer({size:16, usage:GPUBufferUsage.STORAGE}); w.device.popErrorScope().then(e => w.seen.push(e === null ? 'no fault' : 'a fault')); });
    }, {valid:false});
}

// One job that the card refuses takes along all that are handed over with it. After the first one each goes by itself
// (a recording of a bundle group, made for one kind of depth and replayed in a pass with another, is such a job: three.js does that by itself)
{
    const black = (a, b, t) => t.diagnostic(`what the screen shows after each picture, with: ${a.seen.join(' ')} / without: ${b.seen.join(' ')}`);

    same('a yard with a bundle group is drawn into two targets, of which one has a depth texture of floats, and the first is shown on the screen', async w => {
        const {T, renderer} = w, yard = new T.Scene(), sheet = new T.Scene(), walls = new T.BundleGroup(), camera = w.eye(), view = w.into('view'), depths = w.into('depths', {depthTexture:new T.DepthTexture(64, 64, T.FloatType)}); renderer.outputColorSpace = T.LinearSRGBColorSpace;
        walls.add(w.mesh(w.box(), w.plain('wall'))); yard.add(walls, w.mesh(w.box(1), w.plain('ball'), 3)); sheet.add(w.mesh(w.box(), w.plain('sheet', {colorNode:T.texture(view.texture, T.uv())})));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { w.look(view, yard, camera); w.look(depths, yard, camera); renderer.render(sheet, camera); w.seen.push(renderer.domElement.toDataURL()); });
    }, {valid:false, also:black});

    same('a pass that samples what it draws into (a mirror in which the mirror is seen), and then the screen with the same camera', async w => {
        const {T, renderer} = w, room = new T.Scene(), camera = w.eye(), glass = w.into('glass'); renderer.outputColorSpace = T.LinearSRGBColorSpace; room.add(w.mesh(w.box(), w.plain('mirror', {colorNode:T.texture(glass.texture, T.uv())})), w.mesh(w.box(1), w.plain('chair'), 3));
        for (let i = 0; i < 4; i++) await w.page.frame(() => { w.look(glass, room, camera); renderer.render(room, camera); w.seen.push(renderer.domElement.toDataURL()); });
    }, {valid:false, also:black});

    same('something that is made only once, in the same task as a job that is refused', async w => {
        const {T} = w, sky = new T.Scene(), room = new T.Scene(), camera = w.eye(), glass = w.into('glass'), light = w.into('light of the sky'); sky.add(w.mesh(w.box(), w.plain('sky'))); room.add(w.mesh(w.box(), w.plain('mirror', {colorNode:T.texture(glass.texture, T.uv())})));
        await w.page.frame(() => { w.look(light, sky, camera); w.look(glass, room, camera); }); light.texture.name = 'light'; await w.page.frame();
        await w.page.frame(() => { light.dispose(); w.look(light, sky, camera); w.look(glass, room, camera); }); for (let i = 0; i < 3; i++) await w.page.frame(() => w.look(glass, room, camera)); w.seen.push(w.token(light));
    }, {valid:false});
}

// The picture of a canvas and that of a headset end with the task in which they were given
{
    const canvas = (w, name, usage, format = 'rgba8unorm') => { const c = w.gpu.canvas(name), x = c.getContext('webgpu'); x.configure({device:w.device, format, usage}); return {c, x}; };
    const fill = (w, x, n) => { const e = w.device.createCommandEncoder({label:`${n}`}); e.beginRenderPass({colorAttachments:[{view:x.getCurrentTexture().createView(), loadOp:'clear', storeOp:'store', clearValue:{r:n, g:0, b:0, a:1}}]}).end(); w.device.queue.submit([e.finish()]); return x.getCurrentTexture(); };
    const own = (T, texture) => Object.assign(new T.ExternalTexture(texture), {generateMipmaps:false, image:{width:64, height:64}});

    same('the picture of another canvas (a map, say) is shown in a scene that is drawn into a target for the next frame', async w => {
        const {T} = w, scene = new T.Scene(), camera = w.eye(), map = canvas(w, 'map', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT), sign = T.texture(new T.Texture(), T.uv()), kept = w.into('kept'); scene.add(w.mesh(w.box(), w.plain('sign', {colorNode:sign})));
        for (let i = 1; i < 4; i++) await w.page.frame(() => { sign.value = own(T, fill(w, map.x, i)); w.look(kept, scene, camera); }); w.seen.push(w.token(kept));
    });
    same('the picture of another canvas is copied for the next frame (copyTextureToTexture)', async w => {
        const {T, renderer} = w, map = canvas(w, 'map', GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT), kept = Object.assign(new T.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64), {name:'kept', needsUpdate:true}); renderer.initTexture(kept); await w.page.frame();
        for (let i = 1; i < 4; i++) await w.page.frame(() => renderer.copyTextureToTexture(own(T, fill(w, map.x, i)), kept)); w.seen.push(w.token(kept));
    });
    same('a scene is drawn once into a target, and copied to two other canvases', async w => {
        const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), view = w.into('view', {type:T.UnsignedByteType}), all = [1, 2].map(i => canvas(w, `canvas ${i}`, GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT)); scene.add(w.mesh(w.box(), w.plain('box')));
        for (let i = 0; i < 3; i++) await w.page.frame(() => { camera.position.x = i; camera.updateMatrixWorld(true); w.look(view, scene, camera); for (const {x} of all) renderer.copyTextureToTexture(view.texture, own(T, x.getCurrentTexture())); }); w.seen.push(all.map(({c}) => c.shown));
    }, {also:(a, b, t) => t.diagnostic(`the two canvases show, with: ${a.seen[0]} / without: ${b.seen[0]} ('0': nothing was drawn)`)});
    // (a target whose picture is another one in every frame, as XRManager has it for a headset. Its own may not be copied from: this is a host who brings them himself.)
    const headset = w => () => { const t = w.device.createTexture({label:'eyes', size:[64, 64, 2], format:'rgba16float', usage:GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC}); w.page.brief.add({end() { w.seen.push(['what each eye sees', t.token(0, 0), t.token(0, 1)]); t.destroyed = true; }}); return t; };
    same('a target whose picture the host brings anew in every frame (backend.setXRRenderTargetTextures()) is drawn, and then copied', async w => {
        const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), eyes = headset(w), target = w.into('headset', {depth:2}), kept = Object.assign(new T.DataTexture(new Uint16Array(64 * 64 * 4), 64, 64, T.RGBAFormat, T.HalfFloatType), {name:'for those who watch', needsUpdate:true}); target.texture.isArrayTexture = true; scene.add(w.mesh(w.box(), w.plain('box')));
        for (let i = 0; i < 3; i++) await w.page.frame(() => { renderer.backend.setXRRenderTargetTextures(target, eyes()); camera.position.x = i; camera.updateMatrixWorld(true); renderer.setRenderTarget(target, 0); renderer.render(scene, camera); renderer.setRenderTarget(null); renderer.copyTextureToTexture(target.texture, kept); }); w.seen.push(w.token(kept));
    });
}

// clear() draws on the screen as well (by default a pass for tone mapping and colours follows, here none does)
{
    const world = w => { const {T, renderer} = w, scene = new T.Scene(); scene.add(w.mesh(w.box(), w.plain('box'))); renderer.outputColorSpace = T.LinearSRGBColorSpace; renderer.setClearColor(0xff0000, 1); return {scene, camera:w.eye()}; };

    same('the screen is cleared, and then looked at: toDataURL(), toBlob(), drawImage()', async w => {
        const {scene, camera} = world(w), {renderer} = w, {domElement:canvas} = renderer; await w.page.frame(() => { renderer.render(scene, camera); w.seen.push(canvas.toDataURL()); renderer.clear(); w.seen.push(canvas.toDataURL()); canvas.toBlob(seen => w.seen.push(['blob', seen])); });
    }, {also:(a, b, t) => t.diagnostic(`after clear() the canvas shows, with: "${a.seen[1]}" (the old picture is "${a.seen[0]}") / without: "${b.seen[1]}"`)});
    same('the canvas of a worker is cleared and handed on: transferToImageBitmap()', async w => {
        const {scene, camera} = world(w), {renderer} = w; await w.page.frame(() => { renderer.render(scene, camera); w.seen.push(renderer.domElement.transferToImageBitmap().picture); renderer.clear(); w.seen.push(renderer.domElement.transferToImageBitmap().picture); });
    });
    same('a light map is drawn, the screen cleared, and then the window gets another size', async w => {
        const {scene, camera} = world(w), {renderer} = w, light = w.into('light map'); await w.page.frame(() => renderer.render(scene, camera)); await w.page.frame(() => { w.look(light, scene, camera); renderer.clear(); renderer.setSize(128, 128); }); w.seen.push(w.token(light));
    });
    same('a target whose picture is brought anew in every frame (backend.setXRRenderTargetTextures(), as for a headset) is cleared, and nothing is drawn into it afterwards', async w => {
        const {scene, camera} = world(w), {renderer} = w, map = w.into('map'), target = w.into('headset', {depth:2}); target.texture.isArrayTexture = true;
        for (let i = 0; i < 2; i++) await w.page.frame(() => { const t = w.device.createTexture({label:'eyes', size:[64, 64, 2], format:'rgba16float', usage:GPUTextureUsage.RENDER_ATTACHMENT}); w.page.brief.add({end() { w.seen.push(['what each eye sees', t.token(0, 0), t.token(0, 1)]); t.destroyed = true; }}); renderer.backend.setXRRenderTargetTextures(target, t); w.look(map, scene, camera); renderer.setRenderTarget(target, 1); renderer.clear(); renderer.setRenderTarget(null); });
    });
}

// What a host has made before there was a renderer may be thrown away at any moment, and nobody hears of it
{
    test('a picture that the host made before the renderer is shown in a target, and then thrown away', async t => {
        const runs = []; for (const together of [false, true, false]) {
            const gpu = strictGPU(), photo = gpu.device.createTexture({label:'photo', size:[64, 64], format:'rgba8unorm', usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST}); gpu.device.queue.writeTexture({texture:photo}, new Uint8Array(64 * 64 * 4).fill(7), {bytesPerRow:256}, [64, 64]);
            const w = await world(together, {gpu}), {T} = w, scene = new T.Scene(), other = new T.Scene(), camera = w.eye(), small = w.into('small picture'), map = w.into('map'); scene.add(w.mesh(w.box(), w.plain('frame', {colorNode:T.texture(new T.ExternalTexture(photo), T.uv())}))); other.add(w.mesh(w.box(), w.plain('box')));
            const start = gpu.trace.length; await page.frame(() => { w.look(map, other, camera); w.look(small, scene, camera); photo.destroy(); }); await page.frame(); runs.push({seen:[w.token(small), w.token(map)], trace:gpu.trace.slice(start), errors:gpu.errors, said:[]});
        }
        const [, a, b] = runs, d = difference(a, b); assert.deepEqual(b.errors, [], 'the program is a valid one'); if (d) { d.split('\n').forEach(line => t.diagnostic(line.slice(0, 300))); assert.fail('the card was told something else (see above)'); }
    });
}

// An element of the page that is drawn into a picture (HTMLTexture)
{
    for (const flipY of [true, false]) same(`a sign made of an element is seen in two passes, and painted anew between them (flipY = ${flipY}${flipY ? ', as three has it' : ''})`, async w => {
        const {T, renderer} = w, scene = new T.Scene(), camera = w.eye(), screen = renderer.domElement, element = {painted:'page 1', offsetWidth:64, offsetHeight:64, parentNode:null}; Object.assign(screen, {requestPaint() {}, appendChild(e) { e.parentNode = screen; }});
        const sign = Object.assign(new T.HTMLTexture(element), {flipY, name:'sign'}), [first, second] = ['first', 'second'].map(n => w.into(n)); scene.add(w.mesh(w.box(), w.plain('sign', {colorNode:T.texture(sign, T.uv())})));
        for (let i = 0; i < 2; i++) { sign.needsUpdate = true; await w.page.frame(() => w.look(first, scene, camera)); } // (three leaves out the first upload: the element has not been painted yet)
        await w.page.frame(() => { w.look(first, scene, camera); element.painted = 'page 2'; sign.needsUpdate = true; w.look(second, scene, camera); });
    }, {also:(a, b, t) => { const of = x => x.w.gpu.draws.filter(d => d.pipeline === 'sign' && d.target === 'first').map(d => d.pictures[0].token); t.diagnostic(`what the sign shows in the first pass of the last two pictures, with: ${of(a).slice(-2).join(', then ')} / without: ${of(b).slice(-2).join(', then ')}`); }});
}

// Numbers of one buffer that lie close together are written in one go. A list of a host's own has its places in the order in which he names them, and only what he names is brought up to date
{
    async function crowd(together, list) {
        const w = await world(together), n = 32, array = new Float32Array(16 * n), places = w.T.buffer(array, 'mat4', n), scene = new w.T.Scene(), camera = w.eye(), view = w.into('view'); scene.add(w.mesh(w.box(), w.plain('crowd', {positionNode:places.element(w.T.instanceIndex).mul(w.T.positionLocal).xyz})));
        await page.frame(() => w.look(view, scene, camera)); const at = w.gpu.draws.at(-1).buffers.findIndex(b => b.length === array.length); array.fill(7); for (const [start, count] of list) places.addUpdateRange(start, count); w.gpu.draws.length = 0; let fell = null; try { await page.frame(() => w.look(view, scene, camera)); } catch (e) { fell = e.message; }
        const got = w.gpu.draws.at(-1)?.buffers[at], named = i => list.some(([s, c]) => i >= s && i < s + c); return fell ? `render() throws ${fell.slice(0, 130)}` : `${[...got.keys()].filter(i => named(i) && got[i] !== 7).length} of the numbers named did not arrive, ${[...got.keys()].filter(i => !named(i) && got[i] === 7).length} others did`;
    }
    for (const [title, list] of [
        ['two places of a crowd are named, the later one first', [[256, 16], [0, 16]]], ['a whole part, and then one place within it', [[0, 256], [16, 16]]],
        ['two places near each other, in order: what lies between was changed by the host, but he has not named it', [[0, 16], [64, 16]]]]) test(title, async () => {
        for (const together of [true, false]) assert.equal(await crowd(together, list), '0 of the numbers named did not arrive, 0 others did');
    });
}

// An app and a widget that each bring a copy of this file, on one device
{
    const Widget = await load(three + 'three.webgpu.js?widget');
    test('a widget draws a chart into a target, and the app shows it on the screen', async t => {
        const runs = []; for (const together of [false, true, false]) {
            const gpu = strictGPU(), app = await world(together, {gpu}), widget = await world(together, {gpu, T:Widget}), inside = new Widget.Scene(), outside = new T.Scene(), chart = widget.into('chart'), value = Widget.uniform(0), [here, there] = [app.eye(), widget.eye()]; app.renderer.outputColorSpace = T.LinearSRGBColorSpace;
            inside.add(widget.mesh(widget.box(), widget.plain('bars', {colorNode:value.toVec3()}))); await page.frame(() => widget.look(chart, inside, there)); const picture = new T.ExternalTexture(widget.renderer.backend.get(chart.texture).texture), start = gpu.trace.length, seen = []; outside.add(app.mesh(app.box(), app.plain('sign', {colorNode:T.texture(picture, T.uv())})));
            for (let i = 1; i < 5; i++) await page.frame(() => { value.value = i; widget.look(chart, inside, there); app.renderer.render(outside, here); const shown = gpu.draws.filter(d => d.pipeline === 'sign').at(-1)?.pictures[0].token, drawn = [...gpu.trace].filter(x => x.startsWith('draw into "chart"')).map(x => x.split(' = ')[1]); seen.push(`picture ${i} shows chart ${drawn.indexOf(shown)}`); });
            runs.push({seen, trace:gpu.trace.slice(start), errors:gpu.errors, said:[]});
        }
        const [, a, b] = runs, d = difference(a, b); t.diagnostic(`with: ${a.seen.join(', ')}`); t.diagnostic(`without: ${b.seen.join(', ')}`); assert.deepEqual(b.errors, []); if (d) assert.fail('the app shows the chart of the picture before');
    });
}

// A long task without any new value: the card shall not stand still until its end
{
    test('a simulation makes two thousand steps in one task', async t => {
        const all = {}; for (const together of [true, false]) {
            const w = await world(together, {}), {T, renderer, gpu} = w, list = new T.StorageBufferAttribute(new Float32Array(64), 4), node = T.storage(list, 'vec4', 16), step = T.Fn(() => { const e = node.element(T.instanceIndex); e.assign(e.mul(0.5).add(1)); })().compute(16); await page.frame(() => renderer.compute(step)); const before = gpu.submits.length, had = []; let most = 0;
            await page.frame(() => { for (let i = 1; i <= 2000; i++) { renderer.compute(step); most = Math.max(most, w.jobs.waiting.length); if (i % 500 === 0) had.push(gpu.submits.slice(before).reduce((n, s) => n + s.jobs, 0)); } }); all[together] = {had, most, largest:Math.max(...gpu.submits.slice(before).map(s => s.jobs))};
        }
        for (const [k, v] of Object.entries(all)) t.diagnostic(`together = ${k}: after 500, 1000, 1500 and 2000 steps the card had ${v.had.join(', ')} of them; the largest submit has ${v.largest} jobs`); assert.ok(all.true.most < 200, `${all.true.most} jobs wait at once`);
    });
}

// Two things that must not end the bundling, and one that must not get past it
{
    test('a host tries in a scope of his own what the card can do: that is no fault of a job', async () => {
        const w = await world(true), {device, jobs} = w, scene = new T.Scene(), camera = w.eye(), view = w.into('view'); scene.add(w.mesh(w.box(), w.plain('box'))); let fault = null;
        await page.frame(() => { w.look(view, scene, camera); device.pushErrorScope('validation'); device.createShaderModule({label:'a try', code:'this_is_no_wgsl'}); device.popErrorScope().then(e => { fault = e; }); w.look(view, scene, camera); }); for (let i = 0; i < 3; i++) await page.frame();
        assert.ok(fault); assert.equal(jobs.together, true); assert.deepEqual(w.said.filter(s => /JobQueue/.test(s)), []);
    });
    test('where the device gives a new queue object every time it is asked, whoever writes is heard all the same', async () => {
        const gpu = strictGPU(), {device, queue} = gpu; Object.defineProperty(device, 'queue', {configurable:true, get:() => Object.assign(Object.create(queue), Object.fromEntries(['submit', 'writeBuffer', 'writeTexture', 'onSubmittedWorkDone', 'copyExternalImageToTexture'].map(k => [k, (...a) => queue[k](...a)])))});
        const w = await world(true, {gpu}), scene = new T.Scene(), camera = w.eye(), view = w.into('view'); scene.add(w.mesh(w.box(), w.plain('box'))); const buffer = device.createBuffer({label:'of the host', size:16, usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM});
        await page.frame(() => { w.look(view, scene, camera); assert.ok(w.jobs.waiting.length > 0); device.queue.writeBuffer(buffer, 0, new Float32Array(4)); assert.equal(w.jobs.waiting.length, 0); }); assert.deepEqual(w.gpu.errors, []);
    });
}
