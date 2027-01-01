// Snow with thickness: lies on whatever the sky can see, takes footprints and
// tracks, fills up again while it snows, melts afterwards.
//
//   const snow = weather.snow;                 // the weather system makes and drives it
//   snow.depth                                 // metres on open, level ground now
//   snow.limit = 0.4                           // metres it may reach; null: as each weather says
//   snow.rate = 2                              // twice as fast; 1 closes the cover in half a minute, 20 cm in about four
//   snow.thaw = 0                              // it stays after the fall, also under a clear sky; 1 melts it, 2 twice as fast
//   snow.set(0.2)                              // lay it at once
//   snow.step({ x, z, heading, side: 'left' }) // a boot print; heading like rotation.y, 0 looks along -z
//   snow.roll({ from: {x, z}, to: {x, z}, width: 0.22, tread: 'tyre' })
//   snow.addPresser(mesh)                      // whatever it touches is pressed down
//   snow.depthAt(x, z), snow.standAt(x, z)     // how deep it lies there, how high a boot stands in it
//   snow.dressPlant(tree); snow.shake(tree)    // snow on boughs, and off again
//   snow.capBuilding(house)                    // its wall tops, terraces and roofs show their snow from afar as well
//
// By itself (without the weather system):
//   const snow = makeSnow(T, { scene });
//   snow.update(dt, camera, { fall, thaw, wind, time });    // every frame, processor only
//   await snow.prepare(renderer, camera);                   // every frame, before the scene is drawn
//
// While no snow lies nothing is drawn or computed, and its pictures take no memory.
import { makeSnowField } from './snow_field.js';
import { makeSnowSurface } from './snow_surface.js';
import { snowShading } from './snow_shading.js';
import { dressPlant } from './snow_on_plants.js';
import { capBuilding } from './snow_caps.js';

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const THIN = 0.004;        // metres from which the sheet is drawn; thinner snow is paint
const WHITE = [0.90, 0.92, 0.95];        // fresh snow, when the shading does not say

export function makeSnow(T, { scene, quality = {}, getMaterialRoots, echo = null, parts = {} } = {}) {
    const { enabled = true, limit = null, rate = 1, thaw: warmth = 1 } = quality;
    const make = { makeSnowField, makeSnowSurface, snowShading, dressPlant, capBuilding, ...parts };
    const uniforms = { depth: T.uniform(0).setGroup(T.renderGroup), time: T.uniform(0).setGroup(T.renderGroup) };
    const wind = new T.Vector2(), plants = new Map(), buildings = new Map();
    let field = null, surface = null, shading = null, depth = 0, growing = 0, melting = 0, disposed = false, pictured = false, most = 0.25;
    // The field hears how many metres fell and melted since it was last asked, on a clock that
    // runs only while snow lies. So both always agree on the depth, and neither a slow picture,
    // a page in the background nor a long dry time lays snow at once.
    let clock = 0, passed = 0, fell = 0, gone = 0;
    const dressed = new Set(), stand = new T.Vector3(), eye = new T.Vector3();

    if (enabled) {
        shading = make.snowShading(T);
        field = make.makeSnowField(T, { scene, getMaterialRoots, ...quality.field });
        surface = make.makeSnowSurface(T, { field, shading, quality: quality.surface ?? {} });
        const { mesh } = surface;
        // The same snow must be as bright as the paint it passes into at its border.
        if (echo) for (const m of surface.materials ?? [mesh.material]) if (m?.colorNode) m.colorNode = T.vec4(T.vec4(m.colorNode).rgb.mul(echo), 1);
        mesh.traverse((o) => Object.assign(o.userData, { snowSurface: true, noSnow: true, noRainOcclusion: true, noSupportCheck: true, noWet: true }));
        mesh.visible = false;
        scene.add(mesh);
    }
    const reaches = () => Math.max(0.001, snow.limit ?? most);
    const lies = () => enabled && !disposed && depth > THIN;
    const remains = () => pictured && melting > 0 && field.stats.active === true;

    const snow = {
        uniforms, enabled, limit, rate, thaw: warmth, field, surface, shading, echo,
        /** The colour of new snow (linear), for the paint that goes on where the sheet ends. */
        white: shading?.uniforms?.fresh?.value?.toArray() ?? WHITE,
        /** metres on open, level ground */
        get depth() { return depth; },
        /** 0..1, how much of the ground is white at least: the paint around the sheet follows it */
        get cover() { return smooth(0, 0.020, depth); },        // (the sheet closes between the tufts at two to three centimetres)
        get wind() { return wind; },
        get stats() { return { depth, growing, melting, limit: reaches(), field: field?.stats ?? null, surface: surface?.stats ?? null, plants: [...plants.values()].map((p) => p.stats ?? {}), buildings: [...buildings.values()].map((b) => b.stats) }; },
        set(metres) { depth = enabled ? Math.max(0, metres) : 0; uniforms.depth.value = depth; field?.set(depth); },
        clear() { depth = 0; uniforms.depth.value = 0; field?.clear(); if (surface) surface.mesh.visible = false; },
        step(what) { return lies() ? field.step(what) ?? true : false; },
        roll(what) { return lies() ? field.roll(what) ?? true : false; },
        addPresser(object) { field?.addPresser(object); },
        removePresser(object) { field?.removePresser(object); },
        /** Metres of snow there. y: how high somebody stands; under a roof he is told of the floor and not of the roof. */
        depthAt(x, z, y = null) { return lies() ? field.depthAt(x, z, y) : 0; },
        /** Metres above the solid ground at which a boot comes to rest (the snow below it is pressed together). */
        standAt(x, z, weight = 1, y = null) {
            const d = snow.depthAt(x, z, y), most = Math.max(1e-4, d * 0.94);
            return d > 0 ? d - most * -Math.expm1(-0.17 * Math.sqrt(weight) / most) : 0;
        },
        dressPlant(object, options = {}) {
            if (!enabled || disposed) return null;
            if (plants.has(object)) return plants.get(object);
            const handle = make.dressPlant?.(T, object, { snow, ...options });
            if (!handle) return null;
            const release = handle.dispose?.bind(handle);
            handle.dispose = () => { plants.delete(object); dressed.delete(handle); release?.(); };
            plants.set(object, handle);
            return handle;
        },
        shake(object, strength = 1) { plants.get(object)?.shake?.(strength); },
        /** Level tops of what is built, seen from beyond the sheet around the viewer (snow_caps.js): `object` a group or a mesh that stands still,
         *  `except` a function that says true for a mesh that shall wear none. Before the scene's shaders are compiled, if it can be. */
        capBuilding(object, options = {}) {
            if (!enabled || disposed) return null;
            if (buildings.has(object)) return buildings.get(object);
            const handle = make.capBuilding(T, object, { snow, ...options }), release = handle.dispose.bind(handle);
            handle.dispose = () => { buildings.delete(object); release(); };
            buildings.set(object, handle);
            return handle;
        },
        /** For wrapped materials: does the sky see this place, and does snow still lie there (w)? Around the viewer the snow's own
         *  picture from above knows it to a hand's breadth, in one look; `beyond` is the answer for the rest of the world. There
         *  the same look finds tracks and prints: x y how they slope the snow, z how deep in one the place lies (0..1). Close by z says something else, from 0 to
         *  -1: how surely the ground as a whole holds snow there, though the place itself may be steep. Who wants tracks alone takes max(z, 0).
         *  foot: metres that a pixel covers. */
        seen(world, normal, beyond = T.float(1), foot = T.float(0)) {
            if (!field?.seen) return T.vec4(0, 0, 0, beyond);
            // a steep face lies lower than the texel that saw its upper end
            const steep = T.length(normal.xz).div(T.max(normal.y, 0.25)), slack = steep.mul(field.uniforms.span.div(field.uniforms.texels).mul(2.5)).add(0.05);          // (numbers, and no text: another quality has other ones)
            // Paint lies on the ground, the sheet above it. So a track is looked up where the eye's ray meets the sheet (as high as it
            // still stands there): it goes on without a step where the sheet ends.
            const eye = T.cameraPosition.sub(world).toVar(), ahead = eye.xz.mul(uniforms.depth.mul(normal.y).div(T.max(T.dot(eye, normal), 1)));
            return field.seen(world, slack, beyond, foot, ahead);
        },
        /** 1 where the sheet with thickness lies around the viewer, 0 beyond. */
        near(xz) { return field?.share ? field.share(xz) : T.float(0); },
        /** What will be drawn once snow lies, for compiling ahead: the sheet, and of the snow on the plants dressed so far one of each kind. */
        meshes() { const kinds = new Map(); for (const { early = [] } of plants.values()) for (const mesh of early) kinds.set(mesh.material.uuid + Object.keys(mesh.geometry.attributes), mesh); return surface ? [surface.mesh, surface.hem, ...kinds.values(), ...[...buildings.values()].flatMap((b) => b.early)].filter(Boolean) : []; },
        /**
         * Processor only, once a frame. fall 0..1: how hard it snows; thaw 0..1: how warm it is
         * while it does not; limit: how deep this weather may lay it.
         */
        update(dt, camera, { fall = 0, thaw = 1, limit: weather = null, wind: air = null, time = null } = {}) {
            if (disposed || !enabled) return;
            if (air) wind.set(air.x, air.z ?? air.y ?? 0);
            if (time !== null) uniforms.time.value = time;
            if (fall > 0 && weather > 0) most = weather;
            const full = reaches();
            // Deeper than this weather lays it, it settles slowly to its depth.
            growing = fall > 0 && depth < full ? 0.00092 * fall * snow.rate * (1 - smooth(0.85, 1, depth / full)) : 0;
            melting = fall > 0 ? (depth > full * 1.02 ? 0.0002 * Math.min(1, Math.max(0, snow.thaw)) : 0) : depth > 0 || remains() ? 0.0007 * thaw * Math.max(0, snow.thaw) : 0;
            depth = Math.max(0, depth + (growing - melting) * dt);
            passed += dt; fell += growing * dt; gone += melting * dt;
            if (depth < 1e-5 && melting) depth = 0;
            uniforms.depth.value = depth;
            // Drifts outlive the mean depth: the field knows when the last of it is gone.
            const { mesh } = surface; mesh.visible = pictured && (depth > THIN || remains());
            if (mesh.visible && camera) surface.update(camera);
            if (depth > THIN) for (const handle of plants.values()) if (growing) handle.settle?.(growing * dt / 0.05);
            // (all buildings together take three milliseconds of a frame for their caps, or the first flakes over a village would stop the picture)
            const began = performance.now(); for (const handle of buildings.values()) if (handle.built || performance.now() - began < 3) handle.update(dt);
            // A plant makes its snow when it is first asked with snow lying. One a frame, the nearest
            // first: a whole wood at once would stop the picture for seconds.
            let next = null, least = Infinity;
            if (camera) eye.setFromMatrixPosition(camera.matrixWorld);
            for (const [object, handle] of plants) {
                if (dressed.has(handle)) handle.update?.(dt, camera, { depth, wind, growing });
                else if (depth > THIN) {
                    const far = object.matrixWorld ? stand.setFromMatrixPosition(object.matrixWorld).distanceToSquared(eye) : 0;
                    if (far < least) { least = far; next = handle; }
                }
            }
            if (next) { dressed.add(next); next.update?.(dt, camera, { depth, wind, growing }); }
        },
        /** Builds the shaders of all passes while nothing lies, for a host's loading screen. */
        async warm(renderer, camera) {
            if (disposed || !enabled || pictured || depth > 0) return;
            const { x, z } = camera.getWorldPosition(new T.Vector3());
            field.set(0.01); field.step({ x, z }); field.depthAt(x, z);
            await field.prepare(renderer, camera, clock);
            // (the second look at the land is another one: it compares with the first what has moved)
            field.lookAgain(); await field.prepare(renderer, camera, clock + 1); field.clear();
        },
        async prepare(renderer, camera) {
            if (disposed || !enabled) return false;
            const seconds = passed, up = fell, down = gone;
            passed = fell = gone = 0;
            if (depth <= 0 && !remains()) { if (pictured) { field.clear(); pictured = false; surface.mesh.visible = false; } return false; }
            clock += seconds;
            const drawn = await field.prepare(renderer, camera, clock, { active: true, growing: seconds ? up / seconds : 0, melting: seconds ? down / seconds : 0, wind });
            if (drawn && !pictured) { pictured = true; if (depth > THIN && camera) { surface.mesh.visible = true; surface.update(camera); } }
            return drawn;
        },
        dispose() {
            if (disposed) return; disposed = true;
            for (const handle of [...plants.values(), ...buildings.values()]) handle.dispose();
            if (surface) { scene.remove(surface.mesh); surface.dispose(); }
            field?.dispose();
        },
    };
    return snow;
}
