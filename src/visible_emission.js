// Conservative test for a nonzero native emissive MRT. Dynamic node outputs
// remain eligible even when their current value may be black.
const lit = new WeakMap();      // what was found last in a scene: most of the time it still glows, and nobody has to look through all of it
export function hasVisibleEmission(scene, camera) {
    let found = false;
    const emits = material => material?.visible !== false && !!material && (
        material.emissiveNode != null || material.mrtNode != null || material.isShaderMaterial ||
        (material.emissiveIntensity !== 0 && material.emissive &&
            (material.emissive.r !== 0 || material.emissive.g !== 0 || material.emissive.b !== 0))
    );
    if (scene.overrideMaterial) return emits(scene.overrideMaterial);
    const glows = object => !!object.material && !(camera && !object.layers.test(camera.layers)) && (Array.isArray(object.material) ? object.material : [object.material]).some(emits);
    const shown = object => { for (let o = object; o; o = o.parent) { if (o.visible === false) return false; if (o === scene) return true; } return false; };
    const last = lit.get(scene);
    if (last && shown(last) && glows(last)) return true;
    lit.delete(scene);
    scene.traverseVisible(object => {
        if (found || !glows(object)) return;
        found = true; lit.set(scene, object);
    });
    return found;
}
