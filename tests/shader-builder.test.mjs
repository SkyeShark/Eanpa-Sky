// The builder writes the same shaders with less housekeeping (vendor/three/EANPA_PATCHES.md): nodes that are known by nothing but their own number do not look themselves up, and the
// children of a node are listed without a description of each. What a class or a host does otherwise still counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as WebGPU from '../vendor/three/three.webgpu.js';
import {pretendGPU} from './fixtures/pretend-gpu.mjs';

const T = {...WebGPU, ...WebGPU.TSL}; globalThis.self ??= globalThis; globalThis.requestAnimationFrame ??= f => setTimeout(f, 0).unref(); globalThis.cancelAnimationFrame ??= () => {};
const names = node => [...node._listChildren()].map(n => n.id), asBefore = node => [...node.getChildren()].map(n => n.id);

test('the children of a node are the same as before, in the same order', () => {
    const a = T.float(1), b = T.vec3(a, 2, 3), c = T.uniform(4); class Odd extends T.Node { constructor() { super('float'); this.first = a; this.list = [b, null, 7, c]; this.named = {x:c, _hidden:a, y:{deep:a}, z:b}; this._own = b; this.me = this; this.map = new Map([[1, a]]); this.nothing = null; this.call = Object.assign(() => {}, {isNode:true, id:-1}); } }
    const odd = new Odd(); assert.deepEqual(names(odd), [a.id, b.id, c.id, c.id, b.id, -1]); for (const node of [odd, b, c.mul(b), T.mix(a, c, 0.5), T.texture(new T.Texture(), T.uv())]) assert.deepEqual(names(node), asBefore(node));
});

test('who lists children in a way of their own is asked for them', () => {
    const a = T.float(1), b = T.float(2); class Turned extends T.Node { constructor() { super('float'); this.first = a; this.second = b; } _getChildren() { return super._getChildren().reverse(); } } class Other extends T.Node { * getChildren() { yield b; } }
    assert.deepEqual(names(new Turned()), [b.id, a.id]); assert.deepEqual(names(new Other()), [b.id]);
});

test('nodes of one name are built once, each other one by itself, and an override is heard', async () => {
    const gpu = pretendGPU(), renderer = await gpu.renderer(T), scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 1, 0.1, 100); camera.position.z = 5; camera.updateMatrixWorld(true); let built = 0;
    class Named extends T.TempNode { constructor(name) { super('float'); this.name = name; } getHash(builder) { return this.name || super.getHash(builder); } setup() { built++; return T.float(0.5); } }
    const code = color => { const m = Object.assign(new T.MeshBasicNodeMaterial(), {colorNode:color}), box = new T.Mesh(new T.BoxGeometry(), m), before = new Set(renderer._pipelines.programs.fragment.keys()); scene.clear(); scene.add(box); renderer.render(scene, camera); return [...renderer._pipelines.programs.fragment.values()].filter(p => !before.has(p.code)).map(p => p.code).join(''); };
    code(T.vec3(new Named('same'), new Named('same'), new Named('other'))); assert.equal(built, 2); built = 0; code(T.vec3(new Named(''), new Named(''), 0.25)); assert.equal(built, 2);
    const plain = T.vec3(0.125, 0.25, 0.375).toVar('plain'), other = T.vec3(0.625, 0.75, 0.875), text = code(T.overrideNode ? T.overrideNode(plain, () => other, plain.mul(2)) : plain.mul(2)); assert.match(text, T.overrideNode ? /0\.625/ : /0\.125/);
});
