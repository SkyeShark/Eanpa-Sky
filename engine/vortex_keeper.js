// Decides when a tornado forms, where it goes and how it dies. The look lives in
// funnel.js; this only moves its numbers, from the time alone, so the same
// weather always makes the same tornado.
//
//   weather.setWeather('tornado')                    one forms ahead of the viewer
//   weather.tornado.spawn({ x, z, radius, heading }) or place one yourself, in any weather with low clouds
//   weather.tornado.dismiss()                        it thins to a rope and lifts
//
// Time here is the sum of the steps it is given. The host's clock may start late,
// jump or run backwards; that changes nobody's age.

const ease = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const pick = (n, salt) => { const x = Math.sin(n * 91.7 + salt * 47.3) * 43758.5453; return x - Math.floor(x); };

export function makeTornadoKeeper(T, { pass, sky, groundAt = () => 0 }) {
    const f = pass.uniforms, view = new T.Vector3();
    const FORMING = 34, ROPING = 24;
    let live = null, count = 0, quietUntil = 0, time = 0;
    const rest = () => { pass.mesh.visible = false; f.strength.value = f.dust.value = f.wall.value = 0; };
    const api = {
        get active() { return live !== null; },
        /** where it stands, or null */
        get position() { return live ? { x: live.x, z: live.z, radius: f.rGround.value, strength: f.strength.value } : null; },
        /** x, z: metres. radius: at the ground. heading: radians, speed: m/s. life: seconds before it ropes out. age: start part-way. */
        spawn({ x, z, radius = 20, heading = 0, speed = 9, life = 240, age = 0, dust = [0.27, 0.235, 0.21] } = {}) {
            count++;
            live = { x, z, radius, heading, speed, life, born: time - age, ending: null, seed: count, placed: true };
            f.dustColor.value.set(...dust);
            return live;
        },
        dismiss() { if (live && live.ending === null) live.ending = time; },
        /** takes it away at once, for a cut */
        clear() { live = null; quietUntil = 0; rest(); },
        /** wanted: 0..1, how much the weather asks for one. `cut`: it was set at once and not blended. */
        update(dt, camera, wanted, cut = false) {
            const now = time += dt;
            // the weather's own one goes with it, one that was placed by hand stays
            if (wanted < 0.2) {
                quietUntil = 0;
                if (live && !live.placed) { if (cut) api.clear(); else live.ending ??= now; }
            }
            if (!live && wanted > 0.35 && now >= quietUntil && camera) {
                // ahead of the viewer, off to one side, crossing the view
                camera.getWorldDirection(view);
                const ahead = Math.atan2(view.z, view.x), n = count + 1;
                const at = ahead + (pick(n, 1) - 0.5) * 0.7, away = 1050 + pick(n, 2) * 500;
                const side = pick(n, 3) < 0.5 ? -1 : 1;
                api.spawn({
                    x: camera.position.x + Math.cos(at) * away, z: camera.position.z + Math.sin(at) * away,
                    radius: 15 + pick(n, 4) * 15, heading: at + side * (Math.PI / 2 - 0.12), speed: 6 + pick(n, 5) * 5,
                    life: 190 + pick(n, 6) * 140,
                }).placed = false;
            }
            if (!live) return rest();
            const age = now - live.born;
            if (live.ending === null && age > live.life) live.ending = now;
            const form = Math.max(0, Math.min(1, age / FORMING)), rope = live.ending === null ? 0 : ease(0, ROPING, now - live.ending);
            if (rope >= 1) { live = null; quietUntil = now + 45; return rest(); }
            // it wanders around its heading
            const way = live.heading + Math.sin(now * 0.043 + live.seed * 2.1) * 0.5;
            live.x += Math.cos(way) * live.speed * dt;
            live.z += Math.sin(way) * live.speed * dt;
            const y = groundAt(live.x, live.z), base = sky.cloudBaseAt(live.x, live.z) - y;
            f.foot.value.set(live.x, y, live.z);
            // First the storm's base sinks and turns, then the funnel grows down out
            // of it, and dust rises before it has touched the ground.
            // It hangs from the clouds: where those thin out, it does too.
            const cloud = Math.min(1, sky.uniforms.finalMul.value / 0.06);
            f.wall.value = ease(0, 0.5, form) * (1 - ease(0.45, 1, rope)) * cloud;
            f.strength.value = ease(0.18, 0.40, form) * (1 - ease(0.6, 1, rope)) * cloud;
            f.tip.value = Math.max(1 - ease(0.20, 0.92, form) * 1.12, ease(0.25, 1, rope) * 0.7);
            f.dust.value = ease(0.62, 1, form) * (1 - ease(0.1, 0.7, rope)) * cloud;
            f.height.value = Math.max(120, base * 0.68);
            // the lowered base swallows the top ninth of the funnel
            f.drop.value = Math.max(0, base - f.height.value * 0.89);
            f.handover.value = f.height.value * 0.2;
            const grown = 0.55 + 0.45 * form, pulse = 1 + Math.sin(now * 0.31 + live.seed) * 0.06;
            f.rGround.value = live.radius * grown * (1 - rope * 0.72) * pulse;
            f.rTop.value = live.radius * (4.0 + 0.9 * form) * (1 - rope * 0.6);
            // the foot runs ahead of or behind the cloud; a dying rope is dragged far out
            const drag = f.height.value * (0.30 + rope * 0.5), bend = Math.sin(now * 0.05 + live.seed * 3.7);
            f.lean.value.set(-Math.cos(way) * drag + Math.sin(now * 0.037) * 40, -Math.sin(way) * drag + bend * 50);
            f.sway.value.set(Math.sin(now * 0.09 + live.seed) * live.radius * (1.4 + rope * 5), bend * live.radius * (1.4 + rope * 5));
            f.dustRadius.value = live.radius * 8.0 * grown;
            f.dustHeight.value = live.radius * 9.5 * grown;
            // a 60 m/s wall of wind on this radius, slowed for the eye by the size
            f.spin.value = (f.spin.value - dt * 38 / Math.max(14, f.rGround.value)) % (Math.PI * 2000);
            f.time.value = now % 3600;
            pass.mesh.visible = (f.strength.value > 0.002 || f.dust.value > 0.002) && (!camera || pass.place(camera, f.height.value));
        },
        dispose() { live = null; rest(); },
    };
    return api;
}

/**
 * Dust devils: hot, dry, nearly still days lift one off the ground now and then,
 * within a short walk of the viewer. It wanders with the breeze for half a
 * minute or so and falls apart.
 */
export function makeDustDevils(T, { pass, groundAt = () => 0 }) {
    const u = pass.uniforms, view = new T.Vector3();
    let live = null, count = 0, now = 0, next = 18;
    u.column.value = 1;
    return {
        get active() { return live !== null; },
        get position() { return live ? { x: live.x, z: live.z, radius: u.dustRadius.value } : null; },
        /** lets one rise now, at x, z or a little ahead of the viewer */
        spawn(camera, { x, z } = {}) {
            const n = ++count;
            camera.getWorldDirection(view);
            const at = Math.atan2(view.z, view.x) + (pick(n, 11) - 0.5) * 0.9, away = 55 + pick(n, 12) * 85;
            live = {
                x: x ?? camera.position.x + Math.cos(at) * away, z: z ?? camera.position.z + Math.sin(at) * away,
                born: now, life: 28 + pick(n, 13) * 26, size: 0.7 + pick(n, 14) * 0.8, seed: n,
                heading: at + (pick(n, 15) < 0.5 ? -1 : 1) * (1.2 + pick(n, 16) * 0.7),
            };
        },
        update(dt, camera, wind, allowed) {
            now += dt;
            if (!live && allowed && camera && now >= next) this.spawn(camera);
            if (!live) { pass.mesh.visible = false; u.dust.value = 0; return; }
            const age = now - live.born, left = (allowed ? live.life : Math.min(live.life, age + 3)) - age;
            if (!allowed) live.life = Math.min(live.life, age + 3);
            if (left <= 0) { live = null; next = now + 45 + pick(count, 17) * 70; return; }
            const strong = ease(0, 5, age) * ease(0, 8, left);
            const way = live.heading + Math.sin(now * 0.21 + live.seed) * 0.9 + Math.sin(now * 0.53 + live.seed * 2) * 0.4;
            live.x += (Math.cos(way) * 2.4 + wind.x * 0.5) * dt;
            live.z += (Math.sin(way) * 2.4 + wind.z * 0.5) * dt;
            const swell = 1 + Math.sin(now * 0.8 + live.seed) * 0.12;
            u.foot.value.set(live.x, groundAt(live.x, live.z), live.z);
            u.height.value = 60;
            u.strength.value = 0;
            u.rGround.value = u.rTop.value = 1;
            u.dust.value = 0.5 * strong;
            u.dustRadius.value = live.size * 4.4 * swell * (0.5 + 0.5 * strong);
            u.dustHeight.value = live.size * 25 * (0.35 + 0.65 * strong);
            u.lean.value.set(Math.sin(now * 0.31 + live.seed) * 9 * live.size, Math.cos(now * 0.23 + live.seed) * 9 * live.size);
            u.sway.value.set(Math.sin(now * 0.9) * 1.3, Math.cos(now * 0.7) * 1.3);
            u.spin.value = (u.spin.value - dt * 5.5) % (Math.PI * 2000);
            u.time.value = now % 3600;
            pass.mesh.visible = strong > 0.002 && (!camera || pass.place(camera, u.dustHeight.value * 1.8));
        },
        clear() { live = null; pass.mesh.visible = false; },
        dispose() { live = null; },
    };
}
