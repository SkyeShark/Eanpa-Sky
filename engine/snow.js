// Snow with thickness: lies on whatever the sky can see, takes footprints and
// tracks, fills up again while it snows, melts afterwards.
//
//   const snow = makeSnow(T, { scene, quality, parts });
//   snow.update(dt, camera, { fall, wind });       // every frame, processor only
//   await snow.prepare(renderer, camera, time);    // every frame, before the scene is drawn
//
//   snow.depth        metres on open, level ground now
//   snow.limit        metres it may reach (0.25)
//   snow.rate         1: a steady fall closes the cover in half a minute, 20 cm in about four
//   snow.set(0.2)     lay it at once
//   snow.step({ x, z, heading, side })    snow.roll({ from: {x, z}, to: {x, z}, width })
//   snow.addPresser(mesh)                 whatever it touches is pressed down
//   snow.depthAt(x, z)                    for sinking in
//   snow.dressPlant(tree)                 snow on boughs; snow.shake(tree) throws it off
//
// While no snow lies nothing is made, drawn or computed.
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function makeSnow(T, { scene, quality = {}, getMaterialRoots, parts = {} } = {}) {
    const { enabled = true, limit = 0.25, rate = 1, ...tier } = quality;
    const uniforms = {
        depth: T.uniform(0).setGroup(T.renderGroup),        // metres on open, level ground
        time: T.uniform(0).setGroup(T.renderGroup),
    };
    const wind = new T.Vector2(), plants = new Map(), waiting = [], pressers = new Set();
    let field = null, surface = null, depth = 0, growing = 0, melting = 0, disposed = false, failed = null, seen = 0;

    // Made when the first snow falls, not before: its pictures take tens of megabytes.
    const make = () => {
        if (field || failed || disposed || !enabled) return !!field;
        try {
            field = parts.makeSnowField(T, { scene, getMaterialRoots, ...tier.field });
            surface = parts.makeSnowSurface(T, { field, shading: shading(), quality: tier.surface ?? {} });
            const mesh = surface.mesh;
            mesh.traverse((o) => Object.assign(o.userData, { noRainOcclusion: true, noSupportCheck: true, noWet: true, noStrike: true, snowSurface: true }));
            mesh.visible = false;
            scene.add(mesh);
            field.set(depth);
            for (const mark of waiting.splice(0)) field[mark.kind](mark.what);
            for (const object of pressers) field.addPresser(object);
        } catch (error) { failed = error; console.error('[snow] ' + (error?.stack ?? error)); }
        return !!field;
    };
    let shade = null;
    const shading = () => (shade ??= parts.snowShading(T));

    const mark = (kind, what) => {
        if (!enabled || depth < 0.002) return false;
        if (field) field[kind](what); else waiting.push({ kind, what });
        return true;
    };
    const snow = {
        uniforms, limit, rate, enabled,
        get depth() { return depth; },
        get field() { return field; },
        get surface() { return surface; },
        get shading() { return shading(); },
        get stats() { return { depth, growing, melting, field: field?.stats ?? null, surface: surface?.stats ?? null, plants: plants.size, failed: failed ? String(failed) : null }; },
        /** Lay so many metres at once. */
        set(metres) {
            depth = Math.max(0, metres); uniforms.depth.value = depth;
            if (depth > 0) make();
            field?.set(depth);
        },
        clear() { waiting.length = 0; depth = 0; uniforms.depth.value = 0; field?.clear(); field?.set(0); },
        step: (what) => mark('step', what),
        roll: (what) => mark('roll', what),
        addPresser(object) { pressers.add(object); field?.addPresser(object); },
        removePresser(object) { pressers.delete(object); field?.removePresser(object); },
        depthAt: (x, z) => (field && depth > 0 ? field.depthAt(x, z) : 0),
        dressPlant(object, options = {}) {
            if (plants.has(object)) return plants.get(object);
            const handle = parts.dressPlant?.(T, object, { snow, ...options }) ?? null;
            if (!handle) return null;
            const release = handle.dispose?.bind(handle);
            handle.dispose = () => { plants.delete(object); release?.(); };
            plants.set(object, handle);
            return handle;
        },
        shake(object, strength = 1) { plants.get(object)?.shake?.(strength); },
        /** `fall`: 0..1, how hard it snows. `thaw`: 0..1, how warm it is while it does not. */
        update(dt, camera, { fall = 0, thaw = 1, wind: air = null, time = null } = {}) {
            if (disposed || !enabled) return;
            if (air) wind.set(air.x, air.z ?? air.y ?? 0);
            if (time !== null) uniforms.time.value = time;
            // The first flakes stay on the ground as paint: half a minute of a steady
            // fall closes the cover, and what falls from then on has thickness.
            growing = fall > 0 ? 0.00092 * fall * snow.rate * (1 - smooth(0.9, 1, depth / Math.max(0.001, snow.limit))) : 0;
            melting = fall > 0 || depth <= 0 ? 0 : 0.0007 * thaw;
            depth = Math.max(0, depth + (growing - melting) * dt);
            uniforms.depth.value = depth;
            if (depth > 0.004) make();
            if (surface) { surface.mesh.visible = depth > 0.004 && seen > 0; if (surface.mesh.visible) surface.update(camera); }
            for (const handle of plants.values()) handle.update?.(dt, camera, { depth, wind, growing });
        },
        async prepare(renderer, camera, time) {
            if (disposed || !field || depth <= 0) { seen = 0; return false; }
            const drawn = await field.prepare(renderer, camera, time, { active: depth > 0, growing, melting, wind });
            seen++;
            return drawn;
        },
        /** For compiling ahead: makes the parts and returns what will be drawn. */
        warm() { return make() ? [surface.mesh] : []; },
        dispose() {
            if (disposed) return; disposed = true;
            for (const handle of [...plants.values()]) handle.dispose();
            if (surface) { scene.remove(surface.mesh); surface.dispose(); }
            field?.dispose();
        },
    };
    return snow;
}
