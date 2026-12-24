// SeedThree is written for three r184 and imports InstanceNode, which r186 no longer
// exports. It only alters that class so that small instanced meshes share a program;
// without that everything else works. An import map sends its 'three/webgpu' here.
export * from '/vendor/three/three.webgpu.js';
export class InstanceNode { setup() {} update() {} }
