// A yard at the edge of a wood: things of a known size that every weather has to get on with.
// Both look pages show it. Nothing here is a model from a file; the trees come from SeedThree,
// from a folder outside this repository.
//
//   const { group, roots } = makeYard(THREE, { heightAt, lean, straight, at: [x, z] });
//   const trees = await makeTrees(THREE, { base: '/trees', heightAt, list: [{ species, x, z, height }] });
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const value = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};

/** Shed, wall, steps, a plank on trestles, a car, a fence, stones and a log. at: where its middle stands; straight: everything along the axes, as houses are built */
export function makeYard(T, { heightAt: height, lean = false, straight = false, at = [0, 0] } = {}) {
    const roots = [], yard = new T.Group(), heightAt = (x, z) => height(x + at[0], z + at[1]);
    yard.name = 'yard'; yard.position.set(at[0], 0, at[1]);
    const material = (color, roughness, { rough = 0.18, size = 7, metalness = 0 } = {}) => {
        const m = new T.MeshStandardNodeMaterial({ roughness, metalness }), p = T.positionWorld;
        // (each shader takes the processor a second or two to translate)
        if (!lean) m.colorNode = T.color(color).mul(T.mx_noise_float(p.mul(size)).mul(rough).add(T.mx_noise_float(p.mul(size * 0.21)).mul(rough)).add(1));
        else m.color.set(color);
        roots.push(m); return m;
    };
    const add = (geometry, mat, x, y, z, { turn = 0, tilt = 0, roll = 0, parent = yard, name = '' } = {}) => {
        const mesh = new T.Mesh(geometry, mat); mesh.position.set(x, y, z); mesh.rotation.set(tilt, turn, roll, 'YXZ'); mesh.castShadow = mesh.receiveShadow = true; mesh.name = name; parent.add(mesh); return mesh;
    };
    const place = (x, z, turn = 0, name = '') => { const g = new T.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = straight ? 0 : turn; g.name = name; yard.add(g); return g; };
    const box = (w, h, d) => new T.BoxGeometry(w, h, d);
    {
        const planks = material(0x6d4a35, 0.88, { size: 9 }), roof = material(0x4a3f3b, 0.8, { size: 11 }), stone = material(0x8a857b, 0.93, { size: 6, rough: 0.3 }), concrete = material(0x9d9a92, 0.9, { size: 4 });
        const wood = material(0x7d6146, 0.86, { size: 12, rough: 0.25 }), paint = material(0x7c1f1c, 0.35, { rough: 0.02 }), glass = material(0x10151a, 0.12, { rough: 0 }), rubber = material(0x16161a, 0.9), chrome = material(0xb8bcc0, 0.3, { rough: 0, metalness: 1 });
        // shed 4 x 3 m, eaves 2.2 m, ridge 3.25 m, the roof stands out 0.3 m
        const shed = place(-8, -11, 0.42, 'shed');
        add(box(4, 2.3, 3), planks, 0, 1.15, 0, { parent: shed });
        const gable = new T.BufferGeometry().setFromPoints([[2, 2.3, 1.5], [2, 2.3, -1.5], [2, 3.2, 0], [-2, 2.3, -1.5], [-2, 2.3, 1.5], [-2, 3.2, 0]].map((p) => new T.Vector3(...p))); gable.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(12), 2)); gable.computeVertexNormals();
        add(gable, planks, 0, 0, 0, { parent: shed });
        const pitch = Math.atan2(0.9, 1.5), length = 1.5 / Math.cos(pitch) + 0.36;
        for (const side of [-1, 1]) add(box(4.6, 0.07, length), roof, 0, 3.24 - Math.sin(pitch) * length / 2, side * Math.cos(pitch) * length / 2, { tilt: side * pitch, parent: shed, name: 'roof' });
        add(box(0.9, 1.9, 0.05), material(0x3f3127, 0.8), 0.7, 0.95, 1.52, { parent: shed }); add(box(0.7, 0.6, 0.05), glass, -0.95, 1.45, 1.52, { parent: shed });
        // wall 6 m, 1.1 m high, with a coping
        const wall = place(5.4, -10.4, -0.12, 'wall'); add(box(6, 1.05, 0.3), stone, 0, 0.4, 0, { parent: wall }); add(box(6.1, 0.09, 0.42), concrete, 0, 0.97, 0, { parent: wall });
        // five steps, 0.17 m each
        const steps = place(8.2, -6.2, -0.35, 'steps'); for (let i = 0; i < 5; i++) add(box(1.7, 0.17 * (i + 1) + 0.3, 0.31), concrete, 0, 0.17 * (i + 1) / 2 - 0.15, -0.31 * i, { parent: steps }); add(box(1.7, 1.15, 1.2), concrete, 0, 0.275, -0.31 * 4 - 0.75, { parent: steps });
        // a plank on trestles: snow on it, the ground below stays bare
        const bench = place(3.6, -3.4, 0.5, 'plank'); add(box(2.6, 0.05, 0.42), wood, 0, 0.76, 0, { parent: bench });
        for (const side of [-1, 1]) for (const s of [-1, 1]) add(box(0.05, 0.86, 0.05), wood, side * 0.95, 0.36, s * 0.16, { tilt: s * 0.32, parent: bench });
        // a car: 4.3 x 1.76 x 1.42 m, rounded boxes
        const car = place(-3.2, -5.4, 0.22, 'car'), round = (w, h, d, r) => { const s = new T.Shape(), x = w / 2 - r, y = h / 2 - r; s.absarc(x, y, r, 0, Math.PI / 2); s.absarc(-x, y, r, Math.PI / 2, Math.PI); s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5); s.absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2); const g = new T.ExtrudeGeometry(s, { depth: d - 0.1, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 4, curveSegments: 8 }); g.translate(0, 0, -(d - 0.1) / 2); return g; };
        add(round(4.3, 0.62, 1.72, 0.2), paint, 0, 0.62, 0, { parent: car, name: 'car body' });
        const cabin = new T.Shape(); cabin.moveTo(-1.55, 0); cabin.lineTo(-1.2, 0.46); cabin.quadraticCurveTo(-1.1, 0.55, -0.9, 0.55); cabin.lineTo(0.35, 0.55); cabin.quadraticCurveTo(0.5, 0.55, 0.62, 0.46); cabin.lineTo(1.2, 0); cabin.closePath();
        const top = new T.ExtrudeGeometry(cabin, { depth: 1.36, bevelSize: 0.05, bevelThickness: 0.08, bevelSegments: 4, curveSegments: 8 }); top.translate(-0.15, 0.93, -0.68); add(top, paint, 0, 0, 0, { parent: car, name: 'car cabin' });
        for (const s of [-1, 1]) { const pane = new T.ShapeGeometry(new T.Shape([[-1.32, 0.05], [-1.06, 0.44], [0.4, 0.44], [0.95, 0.05]].map((p) => new T.Vector2(...p)))); if (s < 0) pane.rotateY(Math.PI).translate(0, 0, 0), pane.scale(-1, 1, 1); add(pane, glass, -0.15, 0.93, s * 0.772, { parent: car }).material.side = T.DoubleSide; }
        for (const x of [-1.32, 1.36]) for (const s of [-1, 1]) { const wheel = new T.CylinderGeometry(0.32, 0.32, 0.2, 28); wheel.rotateX(Math.PI / 2); add(wheel, rubber, x, 0.32, s * 0.78, { parent: car }); const hub = new T.CylinderGeometry(0.19, 0.19, 0.21, 20); hub.rotateX(Math.PI / 2); add(hub, chrome, x, 0.32, s * 0.785, { parent: car }); }
        // a fence along the east side, posts every 2 m
        const posts = [], z0 = -9; for (let i = 0; i < 9; i++) { const x = 11.6 + Math.sin(i * 0.4) * 0.2, z = z0 + i * 2, y = heightAt(x, z); posts.push([x, y, z]); add(new T.CylinderGeometry(0.055, 0.065, 1.35, 10), wood, x, y + 0.5, z, { name: 'fence' }); }
        for (let i = 0; i < 8; i++) for (const h of [0.45, 0.95]) { const [ax, ay, az] = posts[i], [bx, by, bz] = posts[i + 1], len = Math.hypot(bx - ax, by - ay, bz - az), rail = add(box(0.045, 0.1, len + 0.12), wood, (ax + bx) / 2 - 0.07, (ay + by) / 2 + h, (az + bz) / 2, { name: 'fence' }); rail.lookAt(bx - 0.07, by + h, bz); }
        // stones and a log
        for (const [x, z, r, s] of [[1.2, -6.6, 0.42, 1], [1.9, -6.1, 0.24, 2], [-1.6, 4.2, 0.55, 3], [6.2, 0.8, 0.34, 4], [-6.4, -3.4, 0.3, 5]]) { const g = new T.IcosahedronGeometry(r, 4), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = new T.Vector3().fromBufferAttribute(p, i), k = 1 + (value(v.x * 3 / r + s * 7, v.z * 3 / r + v.y * 2 / r) - 0.5) * 0.5; p.setXYZ(i, v.x * k * 1.15, v.y * k * 0.72, v.z * k); } g.computeVertexNormals(); add(g, stone, x, heightAt(x, z) + r * 0.25, z, { turn: s, name: 'stone' }); }
        const log = new T.CylinderGeometry(0.17, 0.2, 2.6, 20); log.rotateZ(Math.PI / 2); add(log, wood, -5.6, heightAt(-5.6, 1.4) + 0.14, 1.4, { turn: 0.6, name: 'log' });
    }
    return { group: yard, roots };
}

/** list: [{ species, x, z, height, seed, level, controls }], each `made` once and then copied for every further place of the same kind */
export async function makeTrees(T, { base = '/trees', heightAt, list, told = () => {} }) {
    const generator = await import(base + '/src/api/seedthree.js'), loader = new T.TextureLoader(), kinds = new Map(), trees = [];
    const loadTexture = async (url, { srgb = false } = {}) => { const t = await loader.loadAsync(url); t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; };
    const loadModel = (url) => new globalThis.GLTFLoader().loadAsync(url);          // (fruit and the like)
    for (const { species, x, z, height = 10, seed = 7, level = 'LOD0', controls = {}, turn = 0, name = species } of list) {
        try {
            const kind = JSON.stringify([species, height, seed, level, controls]);
            let first = kinds.get(kind), object;
            if (first) object = first.clone();
            else { object = (await generator.createTree({ species, seed, controls: { height, ...controls }, level, loadTexture, loadModel, assetsDir: base + '/assets' })).object; kinds.set(kind, object); told(`tree ${name}`); }
            object.position.set(x, heightAt(x, z) - 0.04, z); object.rotation.y = turn; object.name = 'tree ' + name; object.visible = true;
            // (leaves hold no pools: their shader can do without them)
            object.traverse((o) => { if (!o.isMesh) return; o.castShadow = o.receiveShadow = true; for (const m of [o.material].flat()) Object.assign(m.userData, { noPuddles: true, wetAllRound: !(m.alphaTest > 0) }); });
            trees.push(object);
        } catch (error) { console.warn(`tree ${name}: ${error.stack}`); }
    }
    return trees;
}
