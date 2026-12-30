// What the camera and the lights of a page bring into a shader is made with the first shader that asks for it, and three orders
// the uniforms of a shader by their age. Made while the first sky was compiled, they were younger than the uniforms of that sky and
// older than those of every later one: so after another quality or world was chosen, the same rock had another text, and the graphics
// driver compiled all land again.
//
//   await compileFirst(THREE, renderer, scene, camera);      // once, when the lights of the page are there and before the first sky
//
// Now they are older than every sky, and the shaders of the land can stay (hold() in rebuild_resource_cache.js).

/** something small that asks for everything that lasts as long as the page */
export function firstThing(T) {
    const { vec4, vec3, cameraWorldMatrix, cameraViewMatrix, cameraProjectionMatrix, cameraProjectionMatrixInverse, cameraNormalMatrix, cameraPosition, cameraNear, cameraFar } = T;
    const thing = new T.Mesh(new T.BoxGeometry(0.01, 0.01, 0.01), new T.MeshPhysicalNodeMaterial()), nought = vec4(0);
    let all = cameraPosition.x.add(cameraNear).add(cameraFar).add(cameraNormalMatrix.mul(vec3(0)).x);
    for (const matrix of [cameraWorldMatrix, cameraViewMatrix, cameraProjectionMatrix, cameraProjectionMatrixInverse]) all = all.add(matrix.mul(nought).x);
    thing.material.name = 'the first shader of the page'; thing.material.emissiveNode = vec3(all.mul(0));
    thing.receiveShadow = true; thing.frustumCulled = false;
    return thing;
}

export async function compileFirst(T, renderer, scene, camera) {
    // (into something small, or a buffer as large as the screen would be made for it)
    const thing = firstThing(T), target = new T.RenderTarget(4, 4), before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    try { await renderer.compileAsync(thing, camera, scene); } finally {
        renderer.setRenderTarget(before);
        target.dispose(); thing.geometry.dispose(); thing.material.dispose();
    }
}
