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

// Every tornado is one of these, a little changed. Radius at the ground and below the cloud (in
// `radius`), the curve of its sides and of its axis, its bends, how far it is dragged along, how
// torn it is and how much it throws up.
const KINDS = {
    rope:  { ground: 0.42, top: 1.5, curve: 2.1, hook: 1.0, sway: 3.8, bend: 2.8, drag: 0.42, ragged: 0.75, dust: 0.75 },
    trunk: { ground: 0.95, top: 3.3, curve: 1.5, hook: 2.1, sway: 1.5, bend: 0.6, drag: 0.40, ragged: 0.90, dust: 1.00 },
    pipe:  { ground: 2.20, top: 6.2, curve: 2.2, hook: 1.7, sway: 0.7, bend: 0.3, drag: 0.18, ragged: 1.00, dust: 1.20 },
    cone:  { ground: 0.60, top: 8.4, curve: 1.35, hook: 1.3, sway: 0.7, bend: 0.2, drag: 0.16, ragged: 1.05, dust: 1.05 },
    wedge: { ground: 5.50, top: 11.5, curve: 1.0, hook: 1.2, sway: 0.4, bend: 0.1, drag: 0.08, ragged: 1.25, dust: 2.00 },
};
const STORM = 4100, ASIDE = 2000;               // radius of its storm's base, and how far the tornado stands from its middle (m, on Earth)

const ease = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const pick = (n, salt) => { const x = Math.sin(n * 91.7 + salt * 47.3) * 43758.5453; return x - Math.floor(x); };

/** Tilts it with the land around its foot, over `reach` metres to every side: metres up for each metre along x and along z. `share`: how far it goes there at once. */
// (A height may cost its host a ray: after the first frame one side is asked for in each.)
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const tiltTo = (tilt, live, groundAt, reach, share = 1) => {
    const land = live.land ??= [];
    do { const [x, z] = SIDES[land.length]; land.push(groundAt(live.x + x * reach, live.z + z * reach)); } while (!live.slope && land.length < 4);
    if (land.length === 4) { const a = (land[0] - land[1]) / (2 * reach), b = (land[2] - land[3]) / (2 * reach), least = Math.min(1, 0.6 / Math.max(1e-6, Math.hypot(a, b))); live.slope = [a * least, b * least]; land.length = 0; }
    tilt.set(tilt.x + (live.slope[0] - tilt.x) * share, tilt.y + (live.slope[1] - tilt.y) * share);
};

export function makeTornadoKeeper(T, { pass, sky, groundAt = () => 0, dustColor = [0.27, 0.235, 0.21] }) {
    const f = pass.uniforms, view = new T.Vector3(), unit = sky.cloudUnit ?? 1;
    const FORMING = 34, ROPING = 24;
    let live = null, count = 0, quietUntil = 0, time = 0, storm = null;
    const eye = { x: 0, z: 0 };
    const rest = () => { pass.mesh.visible = false; f.strength.value = f.dust.value = f.wall.value = 0; };
    const api = {
        get active() { return live !== null; },
        /** where it stands, or null */
        get position() { return live ? { x: live.x, z: live.z, radius: f.rGround.value, strength: f.strength.value } : null; },
        /**
         * x, z: metres. radius: the size of a trunk at the ground; the other kinds go by it. heading: radians, speed: m/s.
         * life: seconds before it ropes out. age: start part-way. kind: rope, trunk, pipe, cone or wedge (chance decides).
         * open: radians, where the storm's open side is (if not given: beyond it as the viewer sees it).
         */
        spawn({ x, z, radius = 20, heading = 0, speed = 9, life = 240, age = 0, dust = dustColor, kind = null, open = null } = {}) {
            const n = ++count, chance = pick(n, 8);
            const like = KINDS[kind] ?? (chance < 0.18 ? KINDS.rope : chance < 0.44 ? KINDS.trunk : chance < 0.60 ? KINDS.pipe : chance < 0.84 ? KINDS.cone : KINDS.wedge);
            // The viewer stands under the storm: its base runs across the whole view, and beyond the tornado the
            // sky is a bright band below it. On one side the clear slot, on the other the rain.
            const hand = pick(n, 9) < 0.5 ? -1 : 1;
            open ??= Math.atan2(z - eye.z, x - eye.x) - hand * (0.08 + 0.2 * pick(n, 10));
            const slot = open + hand * (0.62 + 0.2 * pick(n, 11));
            f.slot.value.set(Math.cos(slot), Math.sin(slot));
            const own = Object.fromEntries(Object.entries(like).map(([name, value], i) => [name, value * (0.86 + 0.28 * pick(n, 20 + i))]));
            live = { x, z, radius, heading, speed, life, open, like: own, born: time - age, ending: null, seed: count, placed: true, tip: (like === KINDS.trunk || like === KINDS.cone) && pick(n, 63) < 0.16 ? 0.04 + 0.16 * pick(n, 32) : -0.5, bush: pick(n, 33) };
            // the storm of the one before moves over
            const sx = x - Math.cos(open) * ASIDE * unit, sz = z - Math.sin(open) * ASIDE * unit, late = Math.exp(-age / 40);
            storm = { hand, dx: storm ? (f.storm.value.x - sx) * late : 0, dz: storm ? (f.storm.value.y - sz) * late : 0 };
            f.dustColor.value.set(...dust);
            return live;
        },
        dismiss() { if (live && live.ending === null) live.ending = time; },
        /** takes it away at once, for a cut */
        clear() { live = storm = null; quietUntil = 0; f.storm.value.w = 0; rest(); },
        /**
         * wanted: 0..1, how much the weather asks for one now. `cut`: it was set at once and not blended.
         * wished: how much the weather that is on its way will ask for, seconds: how long the change to it takes.
         * toward: radians, where the wind drives a new one; null: across the view.
         */
        update(dt, camera, wanted, cut = false, { wished = wanted, seconds = Infinity, toward = null } = {}) {
            const now = time += dt;
            if (camera) { eye.x = camera.position.x; eye.z = camera.position.z; }
            // The weather's own one goes with it, one that was placed by hand stays. It goes first, as soon as the change
            // begins: its storm is to stand closed above it until it has thinned out.
            if (wished < 0.2) {
                quietUntil = 0;
                if (live && !live.placed) { if (cut) api.clear(); else if (live.ending === null) { live.ending = now; live.sent = true; live.roping = Math.min(ROPING, Math.max(3, seconds * 0.5)); } }
            } else if (live?.sent) { live.ending = null; live.sent = false; live.roping = ROPING; }        // (its weather has been called back: so is it)
            if (!live && Math.min(wanted, wished) > 0.35 && now >= quietUntil && camera) {
                // ahead of the viewer, off to one side, crossing the view
                camera.getWorldDirection(view);
                const ahead = Math.atan2(view.z, view.x), n = count + 1;
                const at = ahead + (pick(n, 1) - 0.5) * 0.7, away = 1050 + pick(n, 2) * 500;
                const side = pick(n, 3) < 0.5 ? -1 : 1;
                // (it goes with the wind, but passes the viewer at a distance)
                let heading = at + side * (Math.PI / 2 - 0.12);
                if (toward !== null) { const off = Math.atan2(Math.sin(toward - at - Math.PI), Math.cos(toward - at - Math.PI)); heading = Math.abs(off) < 0.65 ? at + Math.PI + (Math.sign(off) || side) * 0.65 : toward; }
                api.spawn({
                    x: camera.position.x + Math.cos(at) * away, z: camera.position.z + Math.sin(at) * away,
                    radius: (15 + pick(n, 4) * 15) * (0.4 + 0.6 * unit), heading, speed: 6 + pick(n, 5) * 5,
                    life: 190 + pick(n, 6) * 140,
                }).placed = false;
            }
            // Its storm closes before it comes, and breaks up when it has gone, not before.
            const asked = ease(0.30, 0.95, wanted), was = f.storm.value.w;
            f.storm.value.w = !storm ? 0 : cut ? asked : Math.max(asked, live ? was : was - dt / Math.min(18, Math.max(2, seconds * 0.4)));
            if (!live && wanted < 0.05 && f.storm.value.w <= 0) { storm = null; f.storm.value.w = 0; }
            if (!live) return rest();
            const age = now - live.born;
            if (live.ending === null && age > live.life) live.ending = now;
            // It leaves as it came: thins to a rope and lifts. One that is called back grows down again from where it is.
            live.out = Math.max(0, Math.min(1, (live.out ?? 0) + (live.ending === null ? -dt / 8 : dt / (live.roping ?? ROPING))));
            const form = Math.max(0, Math.min(1, age / FORMING)), rope = ease(0, 1, live.out);
            // (the next one takes its time, unless this one was sent away with its weather)
            if (live.ending !== null && rope >= 1) { quietUntil = live.sent ? 0 : now + 45; live = null; return rest(); }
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
            const like = live.like, thin = ease(0.05, 0.8, rope), as = (name) => like[name] + (KINDS.rope[name] - like[name]) * thin;
            f.wall.value = ease(0, 0.5, form) * (1 - ease(0.45, 1, rope)) * cloud;
            f.strength.value = ease(0.18, 0.40, form) * (1 - ease(0.6, 1, rope)) * cloud;
            f.tip.value = Math.max(1 - ease(0.20, 0.92, form) * (1 - live.tip), ease(0.25, 1, rope) * 1.2 - 0.5);
            f.dust.value = ease(0.62, 1, form) * (1 - ease(0.1, 0.7, rope)) * cloud;
            f.height.value = Math.max(120, base * 0.80);
            // the lowered base swallows the top tenth of the funnel
            f.drop.value = Math.max(0, base - f.height.value * 0.90);
            f.handover.value = f.height.value * 0.2;
            const grown = 0.55 + 0.45 * form, pulse = 1 + Math.sin(now * 0.31 + live.seed) * 0.06;
            f.rGround.value = live.radius * as('ground') * grown * (1 - rope * 0.35) * pulse;
            f.rTop.value = live.radius * as('top') * (0.82 + 0.18 * form) * (1 - rope * 0.35);
            f.curve.value = as('curve');
            f.hook.value = as('hook');
            f.ragged.value = as('ragged');
            f.bush.value = live.bush;
            // the foot runs ahead of or behind the cloud; a dying rope is dragged far out
            const drag = f.height.value * (as('drag') + rope * 0.4), bend = Math.sin(now * 0.05 + live.seed * 3.7);
            f.lean.value.set(-Math.cos(way) * drag + Math.sin(now * 0.037) * 40, -Math.sin(way) * drag + bend * 50);
            const swing = live.radius * as('sway') * (1 + rope * 1.2), wind = live.radius * as('bend') * (1 + rope * 0.8);
            f.sway.value.set(Math.sin(now * 0.09 + live.seed) * swing, bend * swing);
            f.bend.value.set(Math.cos(now * 0.07 + live.seed * 1.9) * wind, Math.sin(now * 0.061 + live.seed * 0.7) * wind);
            f.dustRadius.value = (live.radius * 7.0 * like.dust + f.rGround.value * 0.6) * grown;
            f.dustHeight.value = live.radius * (3 + 3.6 * like.dust) * grown;
            // (it wanders over hills: the slope under its dust turns gently)
            tiltTo(f.tilt.value, live, groundAt, Math.max(30, f.dustRadius.value * 0.8), live.stands ? 1 - Math.exp(-dt / 1.5) : 1); live.stands = true;
            // its storm stands to one side of it, so on the other the open sky is near
            const settle = Math.exp(-dt / 40), ox = Math.cos(live.open), oz = Math.sin(live.open);
            storm.dx *= settle; storm.dz *= settle;
            f.side.value.set(ox, oz);
            f.storm.value.set(live.x - ox * ASIDE * unit + storm.dx, live.z - oz * ASIDE * unit + storm.dz, STORM, f.storm.value.w);
            f.core.value.set(live.x + storm.dx + (ox * 900 + oz * 2500 * storm.hand) * unit, live.z + storm.dz + (oz * 900 - ox * 2500 * storm.hand) * unit);
            // how far down the sun reaches in below the cloud, from the rim on its side
            const sun = sky.uniforms.cloudLightDir.value, flat = Math.max(1e-3, Math.hypot(sun.x, sun.z)), sx = sun.x / flat, sz = sun.z / flat;
            const along = (sx * ox + sz * oz) * ASIDE, rim = -along + Math.sqrt(Math.max(0, along * along - ASIDE * ASIDE + STORM * STORM));
            f.sunlit.value = sun.y > 0 ? base - rim * unit * sun.y / flat : -1e4;
            const gx = sx + ox * 0.7, gz = sz + oz * 0.7, g = Math.hypot(gx, gz);
            f.glow.value.set(g > 0.1 ? gx / g : ox, g > 0.1 ? gz / g : oz);
            // a 60 m/s wall of wind on this radius, slowed for the eye by the size
            f.spin.value = (f.spin.value - dt * 38 / Math.max(14, f.rGround.value)) % (Math.PI * 2000);
            f.time.value = now % 3600;
            pass.mesh.visible = (f.strength.value > 0.002 || f.dust.value > 0.002) && (!camera || pass.place(camera, f.height.value));
        },
        dispose() { api.clear(); },
    };
    return api;
}

/**
 * Dust devils: hot, dry, nearly still days lift one off the ground now and then, within a short walk of the viewer and
 * where they can see it. It wanders with the breeze for half a minute or so and falls apart. They belong to dry, flat,
 * open land only, so nobody gets them unasked: `enabled` is off at first.
 *
 *   weather.dustDevils.enabled = true        the first one rises within a few seconds, if the day is right for it
 *   weather.dustDevils.missing               what the day lacks: 'sun', 'snow', 'dry', 'calm', 'clear' (see WEATHER.md), or null
 *
 * `clearAt(x, z)`: false where something is built. None rises there, and none walks into it.
 */
export function makeDustDevils(T, { pass, sky = null, groundAt = () => 0, clearAt = null }) {
    const u = pass.uniforms, view = new T.Vector3();
    let live = null, count = 0, now = 0, next = 0, enabled = false, missing = null;
    const open = (x, z) => !clearAt || clearAt(x, z) !== false;
    /** can the viewer see dust that rises here, and does it stand on open, level ground? */
    const fits = (eye, x, z) => {
        const y = groundAt(x, z), top = y + 6, free = open(eye.x, eye.z);       // (who stands on a building looks over it)
        if (!open(x, z) || Math.abs(groundAt(x + 7, z) - y) > 2.5 || Math.abs(groundAt(x, z + 7) - y) > 2.5) return false;
        for (let i = 1; i < 12; i++) { const k = i / 12, px = eye.x + (x - eye.x) * k, pz = eye.z + (z - eye.z) * k; if (groundAt(px, pz) > eye.y + (top - eye.y) * k || (free && !open(px, pz))) return false; }
        return true;
    };
    const api = {
        /** The switch. Turned off while one stands, that one falls apart as it always does. */
        get enabled() { return enabled; },
        set enabled(on) { if (on && !enabled) next = now + 1; enabled = Boolean(on); },
        get missing() { return missing; },
        get active() { return live !== null; },
        get position() { return live ? { x: live.x, z: live.z, radius: u.dustRadius.value } : null; },
        /** lets one rise now, at x, z or a little ahead of the viewer, also while the switch is off */
        spawn(camera, { x, z } = {}) {
            const n = ++count;
            camera.getWorldDirection(view);
            const ahead = Math.atan2(view.z, view.x), half = Math.min(0.55, 0.75 * Math.atan(Math.tan((camera.fov ?? 60) * Math.PI / 360) * (camera.aspect ?? 1)));
            let at = ahead, away = 90, room = x !== undefined;
            // in view if there is room for it, else as near to it as there is
            for (let i = 0; i < 40; i++) {
                at = ahead + (pick(n, 11 + i * 3) - 0.5) * 2 * half * (1 + Math.max(0, i - 16) * 0.22); away = 48 + pick(n, 12 + i * 3) * 80;
                if (room ||= fits(camera.position, camera.position.x + Math.cos(at) * away, camera.position.z + Math.sin(at) * away)) break;
            }
            if (!room) { next = now + 10; return; }
            live = {
                x: x ?? camera.position.x + Math.cos(at) * away, z: z ?? camera.position.z + Math.sin(at) * away, placed: x !== undefined,
                born: now, life: 28 + pick(n, 13) * 26, size: 0.7 + pick(n, 14) * 0.8, seed: n,
                heading: at + (pick(n, 15) < 0.5 ? -1 : 1) * (1.2 + pick(n, 16) * 0.7),
            };
        },
        /** `lacks`: what the day is missing, or null */
        update(dt, camera, wind, lacks = null) {
            now += dt; missing = lacks;
            if (!live && enabled && !lacks && camera && now >= next) api.spawn(camera);
            if (!live) { pass.mesh.visible = false; u.dust.value = 0; return; }
            const allowed = !lacks && (enabled || live.placed), age = now - live.born;
            if (!allowed) live.life = Math.min(live.life, age + 8);             // (the time it always takes to fall apart: any less would cut it)
            const left = live.life - age;
            if (left <= 0) { live = null; next = now + 45 + pick(count, 17) * 70; return; }
            const strong = ease(0, 5, age) * ease(0, 8, left);
            let way = live.heading + Math.sin(now * 0.21 + live.seed) * 0.9 + Math.sin(now * 0.53 + live.seed * 2) * 0.4;
            if (!open(live.x + Math.cos(way) * 14, live.z + Math.sin(way) * 14)) { live.heading += dt * 1.6; way += dt * 1.6; }       // (it turns away from walls)
            live.x += (Math.cos(way) * 2.4 + wind.x * 0.5) * dt;
            live.z += (Math.sin(way) * 2.4 + wind.z * 0.5) * dt;
            const swell = 1 + Math.sin(now * 0.8 + live.seed) * 0.12;
            u.foot.value.set(live.x, groundAt(live.x, live.z), live.z);
            tiltTo(u.tilt.value, live, groundAt, 4);
            u.height.value = 60;
            u.strength.value = 0;
            u.rGround.value = u.rTop.value = 1;
            u.dust.value = strong;
            u.dustRadius.value = live.size * 4.4 * swell * (0.5 + 0.5 * strong);
            u.dustHeight.value = live.size * 25 * (0.35 + 0.65 * strong);
            u.lean.value.set(Math.sin(now * 0.31 + live.seed) * 9 * live.size, Math.cos(now * 0.23 + live.seed) * 9 * live.size);
            u.sway.value.set(Math.sin(now * 0.9) * 1.3, Math.cos(now * 0.7) * 1.3);
            u.spin.value = (u.spin.value - dt * 5.5) % (Math.PI * 2000);
            u.time.value = now % 3600;
            const sun = sky?.uniforms.cloudLightDir.value, flat = sun ? Math.max(1e-3, Math.hypot(sun.x, sun.z)) : 1;
            if (sun) u.glow.value.set(sun.x / flat, sun.z / flat);
            pass.mesh.visible = strong > 0.002 && (!camera || pass.place(camera, u.dustHeight.value * 1.8));
        },
        clear() { live = null; next = Math.max(next, now + 1); pass.mesh.visible = false; },
        dispose() { live = null; },
    };
    return api;
}
