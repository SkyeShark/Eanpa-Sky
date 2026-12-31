// The scene as a reflection wants it drawn: without what only the viewer's own picture has (hands, panes, spray),
// with the shadows as they lie, and with the plain lighting of each material, since a reflection within a reflection
// has no screen to trace on. Renderer, scene and lights are afterwards as they were, also after an error.
//
// One of these serves every capture: they then share one set of compiled materials. After asViewer() that set is the
// one of the viewer's own picture. A side is drawn into targets of the same kind, with the same outputs and in the same
// context, and what belongs to the screen is switched off by numbers and not by another shader: so no material is
// written and compiled a second time for what a mirror shows.
export function makeSceneCapture(T, renderer, scene) {
    const absent = new Set(), lights = new Set(), tiles = new Map(), corner = new T.Vector3();
    const context = T.context({ eanpaReflectionSurfacePass: false }), outputs = T.mrt({ output: T.output });
    let viewer = null;
    const registerObject = (root) => root.traverse((object) => {
        if (object.isLight && object.shadow) lights.add(object);
        if (object.name === 'first_person_viewmodel_motion' || object.userData?.noSSRSource) absent.add(object);
        if (object.material && [object.material].flat().every((material) => material.depthWrite === false)) absent.add(object);
    });
    registerObject(scene);
    /** Targets like those of the viewer's picture, as large as a side. (A renderer keeps what it has built for one kind of target.) */
    const tileOf = (size) => {
        let tile = tiles.get(size);
        if (tile) return tile;
        const like = viewer.target, { type, format } = like.texture, { depthBuffer, stencilBuffer, samples } = like;
        tile = new T.RenderTarget(size, size, { count: like.textures.length, type, format, depthBuffer, stencilBuffer, samples, generateMipmaps: false });
        like.textures.forEach((own, i) => Object.assign(tile.textures[i], { name: own.name, type: own.type, format: own.format, colorSpace: own.colorSpace }));
        if (like.depthTexture) {
            tile.depthTexture = new T.DepthTexture(size, size, like.depthTexture.type);
            tile.depthTexture.format = like.depthTexture.format;
        }
        renderer.initRenderTarget(tile);
        tiles.set(size, tile);
        return tile;
    };
    /**
     * Runs draw() on the scene in that state; it may return a promise.
     * background: what stands behind everything (null: whatever the target holds already)
     * hide: further objects to leave out
     */
    const run = (draw, { background = null, hide = [] } = {}) => {
        const state = T.RendererUtils.saveRendererState(renderer), as = viewer;
        const { background: ownBackground } = scene, ownContext = renderer.contextNode, clears = renderer.autoClearColor;
        const hidden = [], shadows = [];
        for (const group of [absent, hide]) for (const object of group) if (object.visible) { hidden.push(object); object.visible = false; }
        for (const { shadow } of lights) {
            shadows.push([shadow, shadow.autoUpdate, shadow.needsUpdate]);
            shadow.autoUpdate = false; shadow.needsUpdate = false;
        }
        const restore = () => {
            as?.onScreen(true);
            for (const object of hidden) object.visible = true;
            for (const [shadow, auto, needs] of shadows) { shadow.autoUpdate = auto; shadow.needsUpdate = needs; }
            scene.background = ownBackground;
            renderer.autoClearColor = clears;
            renderer.contextNode = ownContext;
            T.RendererUtils.restoreRendererState(renderer, state);
        };
        try {
            renderer.contextNode = as ? as.context() : context;
            renderer.setMRT(as ? as.outputs : outputs);
            as?.onScreen(false);
            scene.background = background;
            renderer.autoClearColor = background !== null;
            renderer.toneMapping = T.NoToneMapping;
            renderer.outputColorSpace = T.LinearSRGBColorSpace;
            const result = draw();
            if (result?.then) return result.finally(restore);
            restore();
            return result;
        } catch (error) { restore(); throw error; }
    };
    return {
        registerObject, run,
        /**
         * From now on every capture is drawn as the viewer's own picture is.
         * target: what that picture is drawn into; outputs: its MRT node; context(): its context node, the very same one;
         * onScreen(false): switches off what only the screen knows (traced rays, occlusion, the probe), by uniforms alone; true: on again
         */
        asViewer(pass) { viewer = pass; },
        /** Draws one side of `cube` through `camera`. behind: a picture of the sky, as large as the side, that stands behind everything instead of `background` */
        side(cube, face, camera, { behind = null, background = null, hide = [] } = {}) {
            const tile = viewer ? tileOf(cube.width) : null, onto = corner.set(0, 0, face);
            if (behind) renderer.copyTextureToTexture(behind, (tile ?? cube).texture, null, tile ? null : onto);
            run(() => { renderer.setRenderTarget(tile ?? cube, tile ? 0 : face); renderer.render(scene, camera); }, { background: behind ? null : background, hide });
            if (tile) renderer.copyTextureToTexture(tile.texture, cube.texture, null, onto);
        },
        /** Builds beforehand what the first side needs. All six share it, and a compiler visits what lies outside of the view as well. */
        prepare(cube, camera, options = {}) {
            return run(async () => { renderer.setRenderTarget(viewer ? tileOf(cube.width) : cube, 0); await renderer.compileAsync(scene, camera); }, options);
        },
        dispose() { absent.clear(); lights.clear(); for (const tile of tiles.values()) tile.dispose(); tiles.clear(); viewer = null; },
    };
}
