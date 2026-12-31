// Snow with body on what the sample scene draws in many copies: its loose rocks and its bushes. Far from the viewer snow is paint, and paint on
// the top of a rock cannot be seen from eye level: they lay bare in deep snow, and a bush only faded to white. So the engine makes closed bodies of
// snow once for every kind and level of detail (engine/snow_on_plants.js, `copies`), and they lie on all copies that are shown at that level now.
//
//   const lod = modelOf(THREE, [near, middle, far], material);        // what the snow is measured on; it is never drawn
//   const laid = makeLaidSnow(THREE, { models: [lod, ...], shown, copies, into, options });
//   laid.update(weather.snow, stamp);          // once a frame; stamp: another number whenever other copies are shown
//   laid.dispose();
//
// shown[kind][level]: the matrices of the copies drawn now. copies[kind]: how many there can be. into: the group they stand in. options: for dressPlant, or a function that gives them for a kind.
export function modelOf(T, geometries, material) {
    const lod = new T.LOD(); geometries.forEach((geometry, i) => lod.addLevel(new T.Mesh(geometry, material), i)); return lod;
}

export function makeLaidSnow(T, { models, shown, copies, into, options = {} }) {
    let on = null, handles = [], laid = null;
    const undress = () => { for (const handle of handles.splice(0)) handle?.dispose(); on = laid = null; };
    return {
        get handles() { return handles; },
        update(snow, stamp) {
            // (another sky brings another snow)
            if ((snow ?? null) !== on) { undress(); on = snow ?? null; if (on) handles = models.map((model, kind) => (copies[kind] ? on.dressPlant(model, { ...(typeof options === 'function' ? options(kind) : options), copies: copies[kind], into }) : null)); }
            if (!on || !(on.depth > 0) || laid === stamp) return;
            laid = stamp; handles.forEach((handle, kind) => handle && shown[kind].forEach((matrices, level) => handle.lay(level, matrices)));
        },
        dispose: undress,
    };
}
