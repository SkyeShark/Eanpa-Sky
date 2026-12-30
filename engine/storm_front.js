// A storm that rolls in from the horizon. The look lives in cloud_volume.js (its
// `storm`); this only moves the line, from the time alone, and says how much of
// the storm's weather has reached the viewer.
//
//   weather.setWeather('stormfront')          it stands on the horizon and comes
//   weather.transitionTo('stormfront', 1, 30) ... it comes up while the sky changes
//   weather.stormFront.distance = 6000        put it somewhere yourself (metres)
//
// Far out the line comes fast, so the wait is short. Near the viewer it slows to
// the pace of a real gust front, about 30 m/s. Once its rain has covered the sky,
// `over` turns true and the ordinary storm takes its place.

const ease = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function makeStormFront(T, { sky, along = null }) {
    const u = sky.uniforms, view = new T.Vector3(), way = new T.Vector3(1, 0, 0);
    let live = false, place = 0, viewer = 0, distance = Infinity, before = 0, wish = null;
    let dropped = false, leaving = false, haste = 1;       // called off, on its way out, and how fast
    const put = () => u.front.value.set(way.x, place, way.z, u.front.value.w);
    const off = () => { live = dropped = leaving = false; distance = Infinity; wish = null; u.front.value.w = u.frontCalm.value = u.frontGrown.value = 0; };
    const toward = (now, target, step) => now + Math.sign(target - now) * Math.min(Math.abs(target - now), step);
    const api = {
        /** seconds shorter or longer: 2 = twice as fast */
        pace: 1,
        get active() { return live; },
        /** metres from the viewer to the line; negative once it has passed */
        get distance() { return distance; },
        set distance(metres) {
            distance = metres;
            // Before it starts nobody knows where the viewer stands: keep the wish until then.
            if (!live) { wish = metres; return; }
            place = viewer - metres;
            put();
        },
        /** unit vector it moves along */
        get way() { return way; },
        /** radians toward where storms come from, or null: from where the viewer looks. For the next one; one that is on its way keeps its course. */
        origin: null,
        /** heading: radians toward the storm; without one it stands at `origin` or where the viewer looks, a little to the side */
        start(camera, { distance: metres = wish ?? (along ? 4700 : 22000), heading = api.origin } = {}) {
            camera.getWorldDirection(view);
            const at = heading ?? Math.atan2(view.z, view.x) + 0.32;
            way.set(-Math.cos(at), 0, -Math.sin(at));
            // on a ring the only long way is along it, as far as its clouds go
            if (along) way.copy(along).multiplyScalar(way.dot(along) < 0 ? -1 : 1);
            viewer = camera.position.x * way.x + camera.position.z * way.z;
            live = true; dropped = leaving = false; wish = null;
            u.front.value.w = u.frontCalm.value = u.frontGrown.value = 0;
            api.distance = metres;
        },
        /** takes it away at once, for a cut */
        clear: off,
        /** a distance that was asked for and never used is not for the storm after the next weather */
        forget() { wish = null; },
        /**
         * wanted: 0..1, how far the weather that brings a storm is in force. `cut`: the weather
         * was set at once and not blended, so nothing fades. `seconds`: how long the change to
         * another weather takes; in a short one the storm leaves faster.
         */
        update(dt, camera, wanted, cut = false, seconds = Infinity) {
            const rising = wanted > before, falling = wanted < before, unit = sky.cloudUnit ?? 1;
            before = wanted;
            const where = () => { if (camera) viewer = camera.position.x * way.x + camera.position.z * way.z; return viewer - place; };
            // A storm whose rain has reached the viewer has passed: whoever asks for one again
            // wants to see it come, so that one goes and the next starts on the horizon.
            const passed = live && where() < -1100 * unit;
            if (cut && (wanted <= 0.02 || (dropped && passed))) off();
            if (!live && wanted > 0.02 && !falling && camera) api.start(camera);
            if (!live) return null;
            if (cut) u.front.value.w = u.frontCalm.value = 1;
            distance = where();
            const speed = distance > 0 ? Math.max(30, Math.min(300, distance / 62)) : 30 - distance * 0.022;
            place += speed * api.pace * dt;
            put();
            // (its light end is for those in front of it: over a viewer who stands below it the next deck closes first)
            u.frontDepth.value = 10500 + 2.2 * Math.max(0, -distance / unit);
            // It is called off by a weather that takes its place, not by one that is still on
            // its way in: a change to the storm front begins with a small `wanted` too.
            if (falling) { dropped = true; leaving ||= wanted <= 0.5; haste = Math.max(1, 26 / seconds); }
            else if (cut || (rising && dropped)) { leaving = !cut && passed; dropped = leaving; }
            // it comes up out of the haze, and leaves the same way
            const target = leaving ? 0 : 1, step = leaving ? dt * haste / 14 : dt / 9;
            u.frontCalm.value = toward(u.frontCalm.value, target, step * (leaving ? 2.4 : 1));
            // the clouds that take over grow first, hidden inside it
            if (!leaving || u.frontCalm.value < 0.02) u.front.value.w = toward(u.front.value.w, target, step);
            // one that is called off half grown stays as low as it is and breaks up
            u.frontGrown.value = Math.max(u.frontGrown.value, u.front.value.w);
            if (leaving && u.front.value.w <= 0) { off(); return null; }
            const d = distance / unit;
            return {
                distance,
                /** 0: still the weather in front of it, 1: the storm's own */
                share: ease(3400, -900, d) * u.front.value.w,
                /** first drops under the line, and all of it once the curtain is here that hangs 300 m behind it (rain_curtain.js) */
                rain: ease(0, -750, d) * u.front.value.w,
                /** the cold air that runs ahead of the rain */
                gust: (ease(2600, 500, d) * (1 - 0.45 * ease(-300, -2500, d))) * u.front.value.w,
                /** how much of the view its dark deck takes in */
                covers: ease(3000, 700, d) * u.front.value.w,
                /** how dark the air below it is, seen from here */
                gloom: ease(30000, 6000, d) * (1 + 0.35 * ease(9000, 2500, d)) * u.front.value.w,
                over: !leaving && d < -6200,
            };
        },
        dispose: off,
    };
    return api;
}
