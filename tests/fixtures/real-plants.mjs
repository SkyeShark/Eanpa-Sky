// The desert's own plant files, read by three's own loader without a browser: the names of modules are looked up as the page's
// import map does it, and a picture is a small grey one (nobody decodes WebP here, and no shader asks what is in it).
import {register} from 'node:module';
import {readFileSync} from 'node:fs';
import {THREE as T} from './real-shaders.mjs';

const vendor = new URL('../../vendor/three/', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`
    const names = {'three':'three.webgpu.js', 'three/webgpu':'three.webgpu.js', 'three/tsl':'three.tsl.js'};
    export const resolve = (name, context, next) => next(names[name] ? '${vendor}' + names[name] : name.startsWith('three/addons/') ? '${vendor}addons/' + name.slice(13) : name, context);`));
globalThis.self ??= globalThis;

const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
export const {loadPlants, makeVegetationScene} = await import('../../src/vegetation.js');

const grey = parser => {
    parser.loadTextureImage = async (index, source) => {
        const t = new T.DataTexture(new Uint8Array(4 * 4 * 4).fill(128), 4, 4); t.name = parser.json.images[source]?.name ?? `picture ${index}`; t.needsUpdate = true;
        parser.associations.set(t, {textures:index}); return t;
    };
    return {name:'grey pictures'};
};
/** a loader that takes its files from the disk */
export const diskLoader = () => {
    const loader = new GLTFLoader(); loader.register(grey);
    loader.loadAsync = async url => { const b = readFileSync(new URL('../../' + url.replace(/^\.\//, '').split('?')[0], import.meta.url)); return loader.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), ''); };
    return loader;
};
/** what the planting fetches: the places, and hulls that nobody needs here */
export const withDisk = async work => {
    const before = globalThis.fetch;
    globalThis.fetch = async url => { try { const text = readFileSync(new URL('../../' + String(url).replace(/^\.\//, '').split('?')[0], import.meta.url), 'utf8'); return {ok:true, status:200, json:async () => JSON.parse(text)}; } catch { return {ok:false, status:404}; } };
    try { return await work(); } finally { globalThis.fetch = before; }
};
