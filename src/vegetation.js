// The saguaros and Joshua trees of the desert, grown in SeedThree (assets/vegetation/ATTRIBUTION.md). Each kind has two
// individuals, a grown one in bloom and a young one, with three levels of detail and a far picture taken from every side.
// An individual stands many times over, in its own size and turn: every level is one instanced mesh for each of its materials.
import { impostorForest, impostorPlugin, impostorSnow } from '../vendor/seedthree/impostor-loader.js';
import { SHADE_LAYER } from './bush_shade.js';
import { createVegetationCollisionStreamer, setCollisionTemplate, setConvexHullLibrary, stemsOf } from './vegetation_collision.js';

const FOLDER = './assets/vegetation/', LAYOUT = FOLDER + 'desert_vegetation_layout_v1.json?v=c9c3e56c';
// height: of the plant the layout was drawn up for, in metres; its sizes are shares of that. foot: how far around the stem the
// ground is felt for. young: the share of the places, the smallest of them, that goes to the young plant, in its own size.
const KINDS = {
    saguaro: { file: 'saguaro.glb', grown: 'saguaro_grown', young: 'saguaro_young', share: 0.3, height: 8.39, foot: 0.72 },
    joshua: { file: 'joshua_tree.glb', grown: 'joshua_tree_grown', young: 'joshua_tree_young', share: 0.35, height: 5.65, foot: 1.15 },
};
const FARTHEST = 1450, SHADED = 200;      // metres

/** Both files, by kind. */
export async function loadPlants(loader) {
    loader.register(impostorPlugin);
    return Object.fromEntries(await Promise.all(Object.entries(KINDS).map(async ([kind, { file }]) => [kind, (await loader.loadAsync(FOLDER + file)).scene])));
}

export async function makeVegetationScene(T, { terrain, plants, snowOf = () => globalThis._weather?.system?.snow ?? null } = {}) {
    impostorSnow.setGroup(T.renderGroup);      // (one for all far pictures: while snow falls it changes in every frame, and would end their recordings)
    const response = await fetch(LAYOUT, { cache: 'force-cache' });
    if (!response.ok) throw new Error(`Unable to load the places of the plants (${response.status})`);
    const layout = await response.json(), group = new T.Group(), individuals = [];
    const owned = { geometries: new Set(), materials: new Set(), textures: new Set() }, collision = createVegetationCollisionStreamer();
    group.name = 'seedthree_desert_vegetation';
    // (rocks stop the player by hulls made from their meshes; without the file they do not stop him)
    const hullLibraryReady = fetch('./assets/collision/convex_hulls_v1.json', { cache: 'force-cache' })
        .then((r) => (r.ok ? r.json() : null)).then((data) => setConvexHullLibrary(data?.species ?? null)).catch(() => 0);

    const own = (material) => {
        if (owned.materials.has(material)) return material;
        owned.materials.add(material);
        for (const value of Object.values(material)) if (value?.isTexture) owned.textures.add(value);
        // No pool stands on a stem, and rain runs down it on every side.
        Object.assign(material.userData, { noPuddles: true, wetAllRound: !material.isMeshSSSNodeMaterial });
        return material;
    };
    /** the lowest ground around a stem: on a slope no root hangs in the air */
    const groundAt = (x, z, reach) => {
        let low = Infinity;
        for (let i = 0; i < 9; i++) { const a = i * Math.PI / 4, r = i ? reach : 0; low = Math.min(low, terrain?.heightAt?.(x + Math.cos(a) * r, z + Math.sin(a) * r) ?? 0); }
        return low;
    };
    /** a mesh of the file in the plant's own space, many times */
    const manyOf = (source, toPlant, count) => {
        const matrix = toPlant.clone().multiply(source.matrixWorld), geometry = matrix.equals(new T.Matrix4()) ? source.geometry : source.geometry.clone().applyMatrix4(matrix);
        const mesh = new T.InstancedMesh(geometry, own(source.material), count);
        owned.geometries.add(source.geometry).add(geometry);
        mesh.count = 0; mesh.receiveShadow = true; mesh.frustumCulled = false;
        // (to the snow on the ground a stem is crown as well, no floor of its own)
        mesh.userData.snowSoft = source.userData.snowSoft ?? 'wood';
        if (source.userData.snowSoft === true) source.material.userData.snowSoft = true;
        return mesh;
    };
    const settle = (name, root, places) => {
        let lod = null;
        root.updateWorldMatrix(true, true); root.traverse((o) => { if (o.isLOD) lod ??= o; });
        if (!lod) throw new Error(`${name}: no levels of detail in the file`);
        const toPlant = root.matrixWorld.clone().invert(), last = lod.levels.length - 1, model = new T.LOD(), count = places.length;
        const levels = lod.levels.slice(0, last).map(({ object, distance }, i) => {
            const meshes = [], alone = new T.Group();
            object.traverse((source) => {
                if (!source.isMesh) return;
                const mesh = manyOf(source, toPlant, count), one = new T.Mesh(mesh.geometry, mesh.material);
                mesh.name = `${name}, level ${i}, ${source.material.name}`; mesh.castShadow = i < 2;
                Object.assign(one.userData, source.userData);
                alone.add(one); group.add(mesh); meshes.push(mesh);
            });
            model.addLevel(alone, distance);      // (what the snow is made for: nobody draws it)
            return { meshes, from: distance };
        });
        // Far away: one picture a plant, turned to whoever draws it. A second row of them, which only the sun sees, throws the
        // shadows of the middle level, whose own mesh would cost more than its shadow shows.
        const [picture, shades] = [0, 1].map((i) => {
            const forest = impostorForest(root, count), { material } = forest;
            own(material); material.userData.noSnow = true;                                  // (it wears its own)
            Object.assign(forest.userData, { noWet: true, farPicture: true }); owned.geometries.add(forest.geometry);
            forest.name = `${name}, ${i ? 'shadows of the middle level' : 'far picture'}`; forest.count = 0;
            if (i) { forest.layers.set(SHADE_LAYER); forest.receiveShadow = false; }
            group.add(forest);
            return forest;
        });
        levels.push({ meshes: [picture], from: lod.levels[last].distance });
        individuals.push({ name, levels, shades, model, places, sink: root.position.y, counts: [], signature: '', snow: null });
        setCollisionTemplate(name, stemsOf(T, lod.levels[last - 1].object, toPlant));
        collision.registerSpecies(name, places);
    };
    for (const [kind, scene] of Object.entries(plants)) {
        const { grown, young, share, height, foot } = KINDS[kind], [old, small] = [grown, young].map((name) => scene.getObjectByName(name));
        const rows = layout.species[kind].map(([x, z, scale, yaw], id) => ({ id, x, z, scale, yaw })), limit = rows.map((r) => r.scale).sort((a, b) => a - b)[Math.floor(rows.length * share)];
        const tall = heightOf(T, old);
        for (const root of [old, small]) settle(root.name, root, rows.filter((r) => (r.scale < limit) === (root === small)).map((r) => {
            // (a young one keeps its own size, give or take a fifth: blown up to a grown one it would stand there like a tower)
            const scale = root === small ? 0.8 + 0.4 * (r.scale * 7310 % 1) : r.scale * height / tall, y = groundAt(r.x, r.z, foot * r.scale) + root.position.y * scale;
            return { ...r, scale, y, matrix: new T.Matrix4().compose(new T.Vector3(r.x, y, r.z), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), r.yaw), new T.Vector3(scale, scale, scale)) };
        }));
    }

    const lay = (meshes, places) => { for (const mesh of meshes) { places.forEach((p, i) => mesh.setMatrixAt(i, p.matrix)); mesh.count = places.length; mesh.instanceMatrix.needsUpdate = true; } };
    let looked = -Infinity, before = 0, dressedBy = null, disposed = false;
    const update = (camera, t = 0, force = false) => {
        if (disposed || !camera) return;
        collision.refresh(camera.position, t, force);
        // Snow: caps with body on the near ones, made once for each individual, and white in the far pictures. (Another sky brings another snow.)
        const snow = snowOf();
        if (snow !== dressedBy) { dressedBy = snow; for (const plant of individuals) { plant.snow?.dispose(); plant.snow = snow?.dressPlant(plant.model, { copies: plant.places.length, into: group, standing: 'plants' }) ?? null; plant.signature = ''; } force = true; }
        impostorSnow.value = Math.min(1, (snow?.depth ?? 0) / 0.15);
        for (const plant of individuals) plant.snow?.update(Math.max(1e-3, t - before), camera);
        before = t;
        if (!force && t - looked < 0.28) return;
        looked = t;
        for (const plant of individuals) {
            const { levels } = plant, lists = levels.map(() => []), shaded = [], middle = levels.length - 2;
            for (const place of plant.places) {
                const metres = Math.hypot(camera.position.x - place.x, camera.position.y - place.y, camera.position.z - place.z);
                place.currentDistance = metres; place.currentLod = null;
                if (metres > FARTHEST) continue;
                let level = levels.length - 1;
                while (level > 0 && metres / place.scale < levels[level].from) level--;
                place.currentLod = level; lists[level].push(place);
                if (level === middle && metres < SHADED) shaded.push(place);
            }
            const signature = lists.map((list) => list.map((p) => p.id).join()).join('/');
            if (!force && signature === plant.signature) continue;
            plant.signature = signature; plant.counts = lists.map((list) => list.length);
            levels.forEach(({ meshes }, i) => lay(meshes, lists[i]));
            lay([plant.shades], shaded);
            for (let i = 0; i <= middle; i++) plant.snow?.lay(i, lists[i].map((p) => p.matrix));
        }
        globalThis._vegetationStats = { species: Object.fromEntries(individuals.map((plant) => [plant.name, plant.counts])), collision: collision.snapshot() };
    };
    const diagnostics = {
        individuals,
        nearest(name, x, z) {
            const places = individuals.filter((plant) => plant.name.startsWith(name)).flatMap((plant) => plant.places);
            return places.reduce((best, p) => { const d = Math.hypot(p.x - x, p.z - z); return !best || d < best.queryDistance ? { ...p, queryDistance: d } : best; }, null);
        },
        collision: {
            get state() { return collision.snapshot(); }, get hullLibraryReady() { return hullLibraryReady; }, activeProxies: () => collision.activeProxies(),
            forceRefresh(position, time = 0) { collision.refresh(position, time, true); return collision.snapshot(); },
        },
    };
    globalThis._vegetationDiagnostics = diagnostics;
    return {
        group, update, diagnostics, hullLibraryReady, walkSurfaceAt: collision.walkSurfaceAt,
        resolveCamera(camera, previous, time = 0, eyeHeight = 1.82) {
            if (disposed || !camera?.position) return { active: 0, contacts: 0, refreshed: false };
            return collision.resolve(camera.position, previous ?? camera.position, time, eyeHeight);
        },
        // Other things that stop the player, rocks for example: one streamer resolves them all alike.
        registerCollisionSpecies: (name, places) => collision.registerSpecies(name, places),
        dispose() {
            if (disposed) return;
            disposed = true;
            group.removeFromParent();
            for (const plant of individuals) plant.snow?.dispose();
            for (const mesh of group.children) mesh.dispose?.();
            group.clear();
            for (const set of Object.values(owned)) { for (const thing of set) thing.dispose(); set.clear(); }
            collision.dispose();
            globalThis._vegetationStats = null;
            if (globalThis._vegetationDiagnostics === diagnostics) globalThis._vegetationDiagnostics = null;
        },
    };
}

/** Metres above the ground (a root goes a little below it). */
const heightOf = (T, root) => {
    let lod = null; root.updateWorldMatrix(true, true); root.traverse((o) => { if (o.isLOD) lod ??= o; });
    return new T.Box3().setFromObject(lod.levels[0].object).max.y - root.position.y;
};
