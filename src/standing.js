// What stands still is drawn from recordings, one call for all of it (`object.standing`, see vendor/three/EANPA_PATCHES.md). Whatever changes
// together belongs into one set: a set that has changed is drawn as always, and recorded anew once it is still again.
//
//   standStill(temple.group, 'camp', (object) => object.name === 'gate');      // everything below it, except for what moves
//
// set: a name, or a function that gives a mesh its name (null: in no set). moves: what moves stays out, with all that hangs on it.
// `renderer.standing.last` names the sets that are drawn after the others: the land, which all the rest stands on and covers.
// (Where a thing stands is worked out now and never again: whoever moves one all the same calls its updateMatrix().)
export function standStill(object, set, moves = null) {
    if (moves?.(object)) return 0;
    let many = 0;
    if (object.matrixAutoUpdate) { object.updateMatrix(); object.matrixAutoUpdate = false; object.matrixWorldNeedsUpdate = true; }
    if (object.isMesh) { const name = typeof set === 'function' ? set(object) : set; if (name) { object.standing = name; many++; } }
    for (const child of object.children) many += standStill(child, set, moves);
    return many;
}

/** For a node that works for each thing from marks that hardly ever change (what its userData says): a recording asks it for a few things in turn, and not for all in every picture. */
export const seldom = (node) => { node.inTurn = true; return node; };

/** The sets of the sample scene. Rocks come and go as the viewer turns, plants and bushes as he walks, the rest never. */
export function standingScene({ terrain = null, temple = null, dressing = null, vegetation = null }) {
    const rocks = new Set(); terrain?.traverse((object) => { if (object.name === 'eanpa_instanced_desert_rock_chunks') object.traverse((rock) => rocks.add(rock)); });
    return {
        land: terrain ? standStill(terrain, (mesh) => (rocks.has(mesh) ? 'rocks' : 'land')) : 0,
        // (the orb turns with its lamps, and the gate sinks into the ground)
        camp: temple ? standStill(temple.group, 'camp', (object) => object.name === 'authored_inanna_orb_pivot' || object.userData.authoredRetractingDoor === true) : 0,
        bushes: dressing ? standStill(dressing.group, 'bushes') : 0,
        plants: vegetation ? standStill(vegetation.group, 'plants') : 0,
    };
}
