// The snow on the desert's loose rocks. Far from the viewer snow is paint, and paint on the top of a rock cannot be seen from eye level: they lay
// bare in deep snow. So each piece wears a closed cushion on its upper side, made once by the engine for every level of detail
// (engine/snow_on_plants.js, `rock`) and laid on all copies that are shown at that level now. Around the viewer the snow on the ground
// lies on them itself, with thickness, and the cushions give way to it.
//
//   const cushions = makeRockSnow(THREE, { levels, shown, copies, into });
//   cushions.update(weather.snow, stamp);          // once a frame; stamp: another number whenever other copies are shown
//   cushions.dispose();
//
// levels[piece][level]: geometries. shown[piece][level]: the matrices of the copies drawn now. copies[piece]: how many there can be. into: the group they stand in.
export function makeRockSnow(T, { levels, shown, copies, into }) {
    const nobody = new T.MeshStandardNodeMaterial();          // (the models are measured, never drawn)
    const models = levels.map((each) => { const lod = new T.LOD(); each.forEach((geometry, i) => lod.addLevel(new T.Mesh(geometry, nobody), i)); return lod; });
    let on = null, handles = [], laid = null;
    const undress = () => { for (const handle of handles.splice(0)) handle?.dispose(); on = laid = null; };
    return {
        get handles() { return handles; },
        update(snow, stamp) {
            // (another sky brings another snow)
            if ((snow ?? null) !== on) { undress(); on = snow ?? null; if (on) handles = models.map((model, piece) => (copies[piece] ? on.dressPlant(model, { copies: copies[piece], into, rock: true }) : null)); }
            if (!on || !(on.depth > 0) || laid === stamp) return;
            laid = stamp; handles.forEach((handle, piece) => handle && shown[piece].forEach((matrices, level) => handle.lay(level, matrices)));
        },
        dispose() { undress(); nobody.dispose(); },
    };
}
