// A storm that rolls in from the horizon. The look lives in cloud_volume.js (its
// `storm`); this only moves the line, from the time alone, and says how much of
// the storm's weather has reached the viewer.
//
//   weather.setWeather('stormfront')          it stands on the horizon and comes
//   weather.transitionTo('stormfront', 1, 30) ... after the sky has changed
//   weather.stormFront.distance = 6000        put it somewhere yourself (metres)
//
// Far out the line comes fast, so the wait is short. Near the viewer it slows to
// the pace of a real gust front, about 30 m/s. Once its rain has covered the sky,
// `over` turns true and the ordinary storm takes its place.

const ease = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function makeStormFront(T, { sky, along = null }) {
    const u = sky.uniforms, view = new T.Vector3(), way = new T.Vector3(1, 0, 0);
    let live = false, place = 0, viewer = 0, distance = Infinity, leaving = 0;
    const put = () => u.front.value.set(way.x, place, way.z, u.front.value.w);
    const off = () => { live = false; distance = Infinity; leaving = 0; u.front.value.w = u.frontCalm.value = 0; };
    const api = {
        /** seconds shorter or longer: 2 = twice as fast */
        pace: 1,
        get active() { return live; },
        /** metres from the viewer to the line; negative once it has passed */
        get distance() { return distance; },
        set distance(metres) { distance = metres; place = viewer - metres; put(); },
        /** unit vector it moves along */
        get way() { return way; },
        /** heading: radians toward the storm; without one it stands where the viewer looks, a little to the side */
        start(camera, { distance: metres = along ? 4700 : 22000, heading = null } = {}) {
            camera.getWorldDirection(view);
            const toward = heading ?? Math.atan2(view.z, view.x) + 0.32;
            way.set(-Math.cos(toward), 0, -Math.sin(toward));
            // on a ring the only long way is along it, as far as its clouds go
            if (along) way.copy(along).multiplyScalar(way.dot(along) < 0 ? -1 : 1);
            viewer = camera.position.x * way.x + camera.position.z * way.z;
            live = true; leaving = 0;
            u.front.value.w = u.frontCalm.value = 0;
            api.distance = metres;
        },
        clear: off,
        /**
         * wanted: 0..1, how much the weather asks for a coming storm. `cut`: true when the
         * weather was set at once and not blended, so nothing needs to fade.
         */
        update(dt, camera, wanted, cut = false) {
            if (!live && wanted > 0.02 && camera) { api.start(camera); if (cut) u.front.value.w = u.frontCalm.value = 1; }
            if (!live) return null;
            if (camera) viewer = camera.position.x * way.x + camera.position.z * way.z;
            distance = viewer - place;
            const speed = distance > 0 ? Math.max(30, Math.min(300, distance / 62)) : 30 - distance * 0.022;
            place += speed * api.pace * dt;
            put();
            if (wanted <= 0.001 && cut) { off(); return null; }
            if (wanted > 0.5) leaving = 0;
            else if (wanted <= 0.5 && u.front.value.w > 0) leaving = 1;
            // it comes up out of the haze, and leaves the same way
            const target = leaving ? 0 : 1, step = dt / (leaving ? 14 : 9);
            u.frontCalm.value += Math.sign(target - u.frontCalm.value) * Math.min(Math.abs(target - u.frontCalm.value), step * (leaving ? 2.4 : 1));
            // the clouds that take over grow first, hidden inside it
            if (!leaving || u.frontCalm.value < 0.02) u.front.value.w += Math.sign(target - u.front.value.w) * Math.min(Math.abs(target - u.front.value.w), step);
            if (leaving && u.front.value.w <= 0) { off(); return null; }
            const unit = sky.cloudUnit ?? 1, d = distance / unit;
            return {
                distance,
                /** 0: still the weather in front of it, 1: the storm's own */
                share: ease(3400, -900, d) * u.front.value.w,
                /** rain starts a few hundred metres behind the line */
                rain: ease(-150, -1100, d) * u.front.value.w,
                /** the cold air that runs ahead of the rain */
                gust: (ease(2600, 500, d) * (1 - 0.45 * ease(-300, -2500, d))) * u.front.value.w,
                /** how dark the air below it is, seen from here */
                gloom: ease(30000, 6000, d) * u.front.value.w,
                over: d < -6200,
            };
        },
        dispose: off,
    };
    return api;
}
