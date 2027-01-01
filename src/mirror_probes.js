// A mirror ball shows what stands around IT, wherever the viewer is. So each one gets a picture of its own: six views from
// its middle with the crisp sky behind them, filtered as the light of the sky is and laid into its material as its
// environment. Rays traced on the screen are no help here: most of what a ball shows lies behind the viewer, and rays that
// find something and rays that do not lay side by side in it as noise. The probe around the viewer is no help either: from
// thirty metres on, a ball showed its sky over bare ground.
//
// Mirrors are the convex things a scene marks with userData.ssrConvexGroup (one name for all the meshes of one thing).
// One side a frame, then the filter in slices, then the new picture flows into the old one. A small mirror gets a new
// picture less often, one behind the viewer hardly ever. But one that comes into view with an old picture is next, and so is one that
// shows another weather than there is now: mirrors.watch(() => [snow, light, clouds ...]), numbers of about 0 to 1.
import { makeReflectionEnvironment } from './reflection_environment.js';

export function makeMirrorProbes(T, renderer, scene, viewCamera, capture, { size = 256, most = 4, fade = 60, paintSky = null, now = () => performance.now() } = {}) {
    const mirrors = new Map(), owned = new Map();         // name of a group -> its mirror; material -> the environment it had before
    const eye = new T.Vector3(), sphere = new T.Sphere(), frustum = new T.Frustum(), view = new T.Matrix4();
    const stats = { mirrors: 0, captures: 0, faces: 0, lastCaptureMs: 0 };
    let cube = null, rig = null, tile = null, current = null, face = -1, environment = null, hurried = false, disposed = false, looks = null;
    /** how much of what it shows has changed since its picture was taken */
    const changed = (mirror, now) => { let most = 0; if (now && mirror.looks) now.forEach((v, i) => { most = Math.max(most, Math.abs(v - mirror.looks[i]) || 0); }); return most; };
    const shown = (object) => { for (let o = object; o; o = o.parent) if (!o.visible) return false; return true; };
    const lit = (material) => material?.isMeshStandardMaterial || material?.isMeshStandardNodeMaterial || material?.isMeshPhysicalMaterial || material?.isMeshPhysicalNodeMaterial;

    const open = () => {
        cube = new T.CubeRenderTarget(size, { type: T.HalfFloatType, generateMipmaps: false });
        cube.texture.name = 'output';
        rig = new T.CubeCamera(0.15, viewCamera.far, cube);
        rig.coordinateSystem = renderer.coordinateSystem;
        rig.updateCoordinateSystem();
        renderer.initRenderTarget(cube);
        if (paintSky) {
            // (the panorama of the sky is drawn without depth: a side of the same kind needs no pipeline of its own)
            tile = new T.RenderTarget(size, size, { type: T.HalfFloatType, format: T.RGBAFormat, depthBuffer: false, stencilBuffer: false });
            tile.texture.name = 'eanpa-mirror-sky';
        }
    };
    const registerObject = (root) => root.traverse((object) => {
        const name = object.userData?.ssrConvexGroup;
        if (!name || !object.isMesh || object.isInstancedMesh || object.userData.noSSR || object.userData.noSkyReflection) return;
        const materials = [object.material].flat().filter(lit);
        let mirror = mirrors.get(name);
        if (!mirror) {
            if (!materials.length || mirrors.size >= most || !shown(object)) return;
            if (!cube) open();
            mirror = { objects: new Set(), at: new T.Vector3(), radius: 0, taken: -Infinity, filter: makeReflectionEnvironment(T, renderer) };
            mirror.texture = mirror.filter.update(cube.texture);         // empty for now, but the one its materials keep
            mirror.texture.name = 'eanpa-mirror-pmrem';
            mirrors.set(name, mirror); stats.mirrors = mirrors.size;
        }
        mirror.objects.add(object);
        for (const material of materials) if (material.envMap !== mirror.texture) {
            if (!owned.has(material)) owned.set(material, material.envMap ?? null);
            material.envMap = mirror.texture; material.needsUpdate = true;
        }
    });
    registerObject(scene);

    /** Where it stands and how large it is now; false while it is switched off. */
    const place = (mirror) => {
        let count = 0; mirror.at.set(0, 0, 0); mirror.radius = 0;
        const parts = [...mirror.objects].filter((object) => object.parent && shown(object));
        for (const pass of [0, 1]) for (const object of parts) {
            if (!pass) { object.updateWorldMatrix(true, false); if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere(); }
            sphere.copy(object.geometry.boundingSphere).applyMatrix4(object.matrixWorld);
            if (!pass) { mirror.at.add(sphere.center); count++; if (count === parts.length) mirror.at.divideScalar(count); }
            else mirror.radius = Math.max(mirror.radius, mirror.at.distanceTo(sphere.center) + sphere.radius);
        }
        return count > 0;
    };
    const next = () => {
        eye.setFromMatrixPosition(viewCamera.matrixWorld);
        frustum.setFromProjectionMatrix(view.multiplyMatrices(viewCamera.projectionMatrix, viewCamera.matrixWorldInverse), viewCamera.coordinateSystem, viewCamera.reversedDepth);
        const here = looks?.() ?? null; let found = null, longest = 1;
        for (const mirror of mirrors.values()) {
            if (!place(mirror)) continue;
            const large = mirror.radius / Math.max(eye.distanceTo(mirror.at), mirror.radius);
            const seen = frustum.intersectsSphere(sphere.set(mirror.at, mirror.radius)); if (seen && !mirror.seen) mirror.due = true; mirror.seen = seen;
            let pause = seen ? (mirror.due ? 2 : Math.min(12, Math.max(2, 0.2 / large))) : 20; if (changed(mirror, here) > 0.1) pause = Math.min(pause, seen ? 1 : 6);
            const waited = (now() - mirror.taken) / (pause * 1000);
            if (waited >= longest) { longest = waited; found = mirror; }
        }
        return found;
    };
    const begin = (mirror) => {
        const here = looks?.() ?? null; if (changed(mirror, here) > 0.4) hurried = true;          // (it has jumped: no slow flowing in)
        current = mirror; face = 0; mirror.taken = now(); mirror.due = false; mirror.looks = here && [...here];
        rig.position.copy(mirror.at); rig.updateMatrixWorld(true);
        for (const side of rig.children) side.standingView = mirror;          // (each mirror leaves itself out: its recordings are not those of another one)
    };
    const drawFace = () => {
        const camera = rig.children[face], behind = paintSky?.(tile, camera) === true;
        capture.side(cube, face, camera, { behind: behind ? tile.texture : null, background: environment, hide: current.objects });
        face++; stats.faces++;
    };
    const done = () => { current = null; face = -1; stats.captures++; };
    return {
        stats, registerObject,
        owns: (material) => owned.has(material),
        has: (object) => mirrors.get(object?.userData?.ssrConvexGroup)?.objects.has(object) === true,
        setEnvironment(texture) { environment = texture; },
        watch(what) { looks = what; },
        /** The light has jumped (another hour, an eclipse): everything anew, and quickly. */
        invalidate() { hurried = true; for (const mirror of mirrors.values()) mirror.taken = -Infinity; },
        /** All of it at once, before the first picture; two rounds where mirrors see each other. */
        captureAll() {
            if (disposed || !environment) return;
            for (let round = Math.min(2, mirrors.size); round > 0; round--) for (const mirror of mirrors.values()) {
                if (!place(mirror)) continue;
                begin(mirror);
                while (face < 6) drawFace();
                mirror.filter.update(cube.texture); mirror.filter.prepare(); done();
            }
        },
        /** One small step a frame. `busy`: another capture has drawn in this frame, so no side now. */
        update(busy = false) {
            if (disposed || !environment || !mirrors.size) return;
            if (!current) {
                const mirror = busy ? null : next();
                if (!mirror) return;
                begin(mirror);
            }
            const started = now();
            if (face < 6) {
                if (busy) return;
                drawFace();
                if (face === 6) {
                    if (!current.filter.begin(cube.texture, { fade: hurried ? 8 : fade })) { current.filter.update(cube.texture); done(); }
                    hurried = false;
                }
            } else if (current.filter.step()) done();
            stats.lastCaptureMs = now() - started;
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            for (const [material, before] of owned) if ([...mirrors.values()].some((mirror) => mirror.texture === material.envMap)) { material.envMap = before; material.needsUpdate = true; }
            for (const mirror of mirrors.values()) mirror.filter.dispose();
            mirrors.clear(); owned.clear();
            cube?.dispose(); tile?.dispose();
        },
    };
}
