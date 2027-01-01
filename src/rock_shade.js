// Shadows of rocks. The rocks that are drawn are only those the camera sees, sorted anew with every step: shadows thrown by them would come and go as one turns.
// So all of them together are one still body of their coarsest shape, drawn in one go, and only the camera of the sun's shadow sees it (see bush_shade.js).
// It is drawn by the side that the sun sees. (As a rule the far side is taken, so that nothing throws its shadow on itself. But the underside of a rock lies close above the
// ground: light came in there between the two, in stripes like a comb.) So that the rock's own face stays lit, all of it is moved on along the sun's rays: its outline stays the same.
import { SHADE_LAYER } from './bush_shade.js';

/** rocks: [{ geometry, matrix }], the geometry with an index; `least`: metres across, what is smaller throws none. behind: so many metres behind the face of a rock its shadow begins. */
export function rockShade(T, rocks, { least = 0.6, behind = 0.16 } = {}) {
    const box = new T.Box3(), size = new T.Vector3(), p = new T.Vector3(), chosen = rocks.filter(({ geometry, matrix }) => { if (!geometry.boundingBox) geometry.computeBoundingBox(); box.copy(geometry.boundingBox).applyMatrix4(matrix).getSize(size); return Math.max(size.x, size.y, size.z) >= least; });
    const count = (f) => chosen.reduce((n, { geometry }) => n + f(geometry), 0), at = new Float32Array(count((g) => g.attributes.position.count) * 3), index = new Uint32Array(count((g) => g.index.count)); let v = 0, k = 0;
    for (const { geometry, matrix } of chosen) {
        const own = geometry.attributes.position, list = geometry.index, first = v;
        for (let i = 0; i < own.count; i++, v++) p.fromBufferAttribute(own, i).applyMatrix4(matrix).toArray(at, v * 3);
        for (let i = 0; i < list.count; i++) index[k++] = first + list.getX(i);
    }
    const body = new T.BufferGeometry(), material = new T.MeshBasicNodeMaterial({ color: 0x000000 }); body.setAttribute('position', new T.BufferAttribute(at, 3)); body.setIndex(new T.BufferAttribute(index, 1)); material.name = 'shadow of the rocks'; material.shadowSide = T.FrontSide;
    material.positionNode = T.positionLocal.sub(T.cameraWorldMatrix.mul(T.vec4(0, 0, 1, 0)).xyz.mul(behind));          // (the camera that draws it looks along the rays; the body itself stands at the origin, unturned)
    const mesh = new T.Mesh(body, material); mesh.name = 'rocks, shadow'; mesh.castShadow = true; mesh.receiveShadow = false; mesh.frustumCulled = false; mesh.visible = chosen.length > 0; mesh.layers.set(SHADE_LAYER);
    Object.assign(mesh.userData, { noWet: true, noSnow: true, noRainOcclusion: true, noSupportCheck: true, rocks: chosen.length, triangles: index.length / 3 });
    return mesh;
}
