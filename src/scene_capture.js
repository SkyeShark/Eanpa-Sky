// The scene as a reflection wants it drawn: without what only the viewer's own picture has (hands, panes, spray),
// with the shadows as they lie, and with the plain lighting of each material, since a reflection within a reflection
// has no screen to trace on. Renderer, scene and lights are afterwards as they were, also after an error.
// One of these serves every capture: they then share one set of compiled materials.
export function makeSceneCapture(T, renderer, scene) {
    const absent = new Set(), lights = new Set();
    const context = T.context({ eanpaReflectionSurfacePass: false }), outputs = T.mrt({ output: T.output });
    const registerObject = (root) => root.traverse((object) => {
        if (object.isLight && object.shadow) lights.add(object);
        if (object.name === 'first_person_viewmodel_motion' || object.userData?.noSSRSource) absent.add(object);
        if (object.material && [object.material].flat().every((material) => material.depthWrite === false)) absent.add(object);
    });
    registerObject(scene);
    return {
        registerObject,
        /**
         * Runs draw() on the scene in that state; it may return a promise.
         * background: what stands behind everything (null: whatever the target holds already)
         * hide: further objects to leave out
         */
        run(draw, { background = null, hide = [] } = {}) {
            const state = T.RendererUtils.saveRendererState(renderer);
            const { background: ownBackground } = scene, ownContext = renderer.contextNode, clears = renderer.autoClearColor;
            const hidden = [], shadows = [];
            for (const group of [absent, hide]) for (const object of group) if (object.visible) { hidden.push(object); object.visible = false; }
            for (const { shadow } of lights) {
                shadows.push([shadow, shadow.autoUpdate, shadow.needsUpdate]);
                shadow.autoUpdate = false; shadow.needsUpdate = false;
            }
            scene.background = background;
            renderer.autoClearColor = background !== null;
            renderer.contextNode = context;
            renderer.setMRT(outputs);
            renderer.toneMapping = T.NoToneMapping;
            renderer.outputColorSpace = T.LinearSRGBColorSpace;
            const restore = () => {
                for (const object of hidden) object.visible = true;
                for (const [shadow, auto, needs] of shadows) { shadow.autoUpdate = auto; shadow.needsUpdate = needs; }
                scene.background = ownBackground;
                renderer.autoClearColor = clears;
                renderer.contextNode = ownContext;
                T.RendererUtils.restoreRendererState(renderer, state);
            };
            try {
                const result = draw();
                if (result?.then) return result.finally(restore);
                restore();
                return result;
            } catch (error) { restore(); throw error; }
        },
        dispose() { absent.clear(); lights.clear(); },
    };
}
