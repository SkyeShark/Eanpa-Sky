// Shadows of bushes. Their leaves are cut out of pictures and far finer than a texel of the sun's shadow map, which measures
// a hand's breadth or two: drawn into it as they are they would cost a million triangles, and as plain cards they would stamp rectangles.
// So every bush gets one simple body in the shape of its crown, with gaps that let some sun through, and only the
// camera of the sun's shadow sees it. Without that a bush stands on bright ground as if it had been pasted there.
//
//   const shades = bushShades(THREE, [{ name, crown, matrices, open, inner }]);     // crown: its geometry, matrices: where each stands
//   group.add(...shades.meshes); shades.settle(depth); shades.dispose();             // depth: metres of snow on the ground
export const SHADE_LAYER = 3;               // (src/main.js lets the sun's shadow camera see it, and nobody else)
// So many metres above the ground (or the snow) a body ends. The shadow map of the sample scene has 19 cm to a texel and a bias as wide: from closer by, the ground beside
// the middle of a texel already counts as lying before the leaves, and the shadow falls apart into even stripes. (At every height of the sun; from 32 cm on there are none.)
const LIFT = 0.32;

/** A lumpy ball round the points of a crown. open: how much of it is gaps. inner: so many of the leaves lie inside (fewer for one that is all spikes). lift: metres above the ground at which it ends below. */
export function shadeBody(T, crown, { open = 0.22, inner = 0.85, lift = LIFT } = {}) {
    const points = crown.attributes.position, ball = new T.IcosahedronGeometry(1, 2), sides = ball.attributes.position, box = new T.Box3().setFromBufferAttribute(points), middle = box.getCenter(new T.Vector3());
    const v = new T.Vector3(), u = new T.Vector3(), reached = new Map(), corner = (i) => {
        u.fromBufferAttribute(sides, i).normalize(); const key = u.toArray().map((x) => Math.round(x * 1000)).join();
        if (!reached.has(key)) {
            // as far as most of the leaves go that lie this way: single twigs that stand out throw no shadow one could see
            const far = []; for (let k = 0; k < points.count; k++) { v.fromBufferAttribute(points, k).sub(middle); const l = v.length(); if (l > 1e-6 && v.dot(u) > l * 0.90) far.push(l); }
            far.sort((a, b) => a - b); const reach = far.length ? far[Math.floor((far.length - 1) * inner)] : 0.02;
            const p = u.clone().multiplyScalar(reach).add(middle); p.y = Math.max(p.y, Math.min(lift, box.max.y * 0.85)); reached.set(key, p);
        }
        return reached.get(key);
    };
    const out = []; for (let i = 0, face = 0; i < sides.count; i += 3, face++) {
        // (gaps where a number that looks thrown says so, the same ones for every bush of a kind)
        const chance = Math.abs(Math.sin(face * 12.9898 + 4.1) * 43758.5453) % 1, [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
        if (chance >= open) out.push(...a, ...b, ...c);
    }
    const body = new T.BufferGeometry(); body.setAttribute('position', new T.Float32BufferAttribute(out, 3)); ball.dispose(); return body;
}

export function bushShades(T, plants) {
    const material = new T.MeshBasicNodeMaterial({ color: 0x000000 }), snow = T.uniform(0).setGroup(T.renderGroup), at = T.positionLocal, stands = T.attribute('standsOn', 'vec3'); material.name = 'shadow of a bush';
    // Snow buries the foot of a bush. Its body then ends as far above the snow as it does above bare ground (within the snow's surface it would throw stripes), and one that is
    // buried whole stays below. standsOn: the ground it stands on, the height of its top, how far above what lies there it ends at most.
    const free = stands.y.sub(stands.x).sub(snow).max(0), ends = stands.x.add(snow).add(free.mul(0.85).min(stands.z)); material.positionNode = T.vec3(at.x, at.y.max(ends).min(stands.y), at.z);
    const meshes = plants.map(({ name, crown, matrices, open, inner }) => {
        const mesh = new T.InstancedMesh(shadeBody(T, crown, { open, inner }), material, matrices.length); matrices.forEach((m, i) => mesh.setMatrixAt(i, m)); mesh.instanceMatrix.needsUpdate = true;
        const p = mesh.geometry.attributes.position; let top = 0; for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
        mesh.geometry.setAttribute('standsOn', new T.InstancedBufferAttribute(Float32Array.from(matrices.flatMap(({ elements: e }) => { const tall = Math.hypot(e[4], e[5], e[6]); return [e[13], e[13] + top * tall, LIFT]; })), 3));
        mesh.name = `${name}, shadow`; mesh.castShadow = true; mesh.receiveShadow = false; mesh.layers.set(SHADE_LAYER); mesh.visible = matrices.length > 0;
        return Object.assign(mesh, { userData: { noWet: true, noSnow: true, noRainOcclusion: true, noSupportCheck: true } });
    });
    return { meshes, material, triangles: meshes.reduce((n, m) => n + m.count * m.geometry.attributes.position.count / 3, 0), settle(depth) { snow.value = depth; }, dispose() { for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); m.dispose(); } material.dispose(); } };
}
