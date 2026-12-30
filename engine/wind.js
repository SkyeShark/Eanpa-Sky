// The wind: one direction for everything that goes with it, from rain and snow to clouds, storms and grass.
//
//   weather.wind.from = 90;       // it comes from the east (degrees of the compass) and turns there within seconds
//   weather.wind.from = null;     // as each weather has it: from the west, and storms from where the viewer looks
//   weather.wind.way, .speed      // now, at the ground: where it blows to (unit vector [x, z]) and how fast (m/s)
//
// North is -z and east is +x, as the sun goes. How strong it is, is the weather's own (`windK`).
const RAD = Math.PI / 180;
const OWN = 282.4;                              // degrees: where it comes from if nobody says otherwise
const VEER = 25;                                // aloft no land slows it down: there it is faster and comes from further to the right

/** unit vector [x, z] that a wind from `degrees` blows to */
export const blowsTo = (degrees) => [-Math.sin(degrees * RAD), Math.cos(degrees * RAD)];

const compass = (degrees) => degrees === null || degrees === undefined || degrees === '' || !Number.isFinite(Number(degrees)) ? null : ((Number(degrees) % 360) + 360) % 360;

/**
 * `unit`: the size of the clouds against those of the Earth. Small ones that raced along would look like toys.
 * `start`: where it comes from at the beginning, as `from`.
 */
export function makeWind({ unit = 1, start = null } = {}) {
    let from = compass(start), back = false;
    // which way it blows, also in calm air: for things that turn with it
    const [x0, z0] = blowsTo(from ?? OWN), vane = { x: x0, z: z0 };
    const turn = (v, degrees, most, share) => {
        const speed = Math.hypot(v.x, v.z);
        if (speed < 1e-6) return 0;
        const [x, z] = blowsTo(degrees), now = Math.atan2(v.z, v.x);
        let way = Math.atan2(z, x) - now;
        way -= Math.round(way / (2 * Math.PI)) * 2 * Math.PI;
        const angle = now + Math.sign(way) * Math.min(Math.abs(way) * share, most);
        v.x = Math.cos(angle) * speed; v.z = Math.sin(angle) * speed;
        return Math.abs(way);
    };
    const api = {
        /** degrees of the compass it comes from, or null: as each weather has it */
        get from() { return from; },
        set from(degrees) {
            const next = compass(degrees);
            back = next === null && (back || from !== null); from = next;
        },
        way: blowsTo(OWN), speed: 0,
        /** radians toward the place it comes from, or null */
        get origin() { return from === null ? null : (from - 90) * RAD; },
        /** unit vector [x, z] a new weather's wind blows to */
        heading: () => blowsTo(from ?? OWN),
        /** What drives the clouds [x, z] over a wind of `speed` at the ground that blows along [x, z]: some 14 m/s on a fair
         *  day. (Slower ones are as true, but one who looks up for a moment takes them for a painting.) */
        aloft(speed, [x, z] = api.heading()) {
            const fast = (11 + 2.1 * Math.min(speed, 9) + Math.max(speed - 9, 0)) * (0.4 + 0.6 * unit), c = Math.cos(VEER * RAD), s = Math.sin(VEER * RAD);
            return [(x * c - z * s) * fast, (z * c + x * s) * fast];
        },
        /** Turns the winds of now, and those a change of weather leads to, to where it is asked to come from. */
        aim(dt, ground, high) {
            if (from === null && !back) return;
            const at = from ?? OWN;
            let left = 0;
            // (aloft it takes longer: the clouds must not swing round like a flag)
            for (const v of ground) left = Math.max(left, turn(v, at, dt * 0.9, 1 - Math.exp(-dt / 1.1)));
            for (const v of high) left = Math.max(left, turn(v, at + VEER, dt * 0.25, 1 - Math.exp(-dt / 4)));
            if (left < 0.01) back = false;
        },
        /** once a frame, with the wind at the ground as it is now */
        note(v, dt = 0) {
            api.speed = Math.hypot(v.x, v.z);
            const [x, z] = api.speed > 0.01 ? [v.x / api.speed, v.z / api.speed] : api.heading();
            turn(vane, Math.atan2(-x, z) / RAD, dt * 0.9, 1 - Math.exp(-dt / 0.4));
            api.way = [vane.x, vane.z];
        },
    };
    return api;
}
