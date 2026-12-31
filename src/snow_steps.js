// The visitor's own boots in the snow: a print wherever a foot comes down, and an eye
// that stands on what the boot has pressed together, not on the ground below it.
//
//   const boots = makeSnowSteps();
//   eye.y += boots.update({ snow, x, z, heading, phase, walking, grounded, dt });
//
// phase: radians of the walk. A turn of it is two sounds of a step but four prints: the
// visitor covers ground faster than legs would, and prints a metre and a half apart look
// like those of a giant.
export function makeSnowSteps({ apart = 0.095, perTurn = 4 } = {}) {
    let last = null, stand = 0, inAir = false, foot = 1;
    const press = (snow, x, z, heading, side, weight = 1) => {
        // to the right of someone who looks along (-sin heading, -cos heading)
        const rx = Math.cos(heading), rz = -Math.sin(heading);
        snow.step({ x: x + rx * apart * side, z: z + rz * apart * side, heading: heading - side * 0.10, side: side > 0 ? 'right' : 'left', weight });
    };
    return {
        update({ snow, x, z, y = null, heading = 0, phase = 0, walking = false, grounded = true, dt = 0 }) {
            const count = Math.floor(phase / (Math.PI * 2) * perTurn), lies = !!snow && snow.depth > 0.004 && (y === null || snow.depthAt(x, z, y) > 0);          // (y: the height of the feet; in a house there is none)
            if (lies && grounded) {
                if (inAir) { press(snow, x, z, heading, 1, 1.5); press(snow, x, z, heading, -1, 1.5); }
                else if (walking && last !== null && count !== last) { foot = -foot; press(snow, x, z, heading, foot); }
            }
            last = count; inAir = !grounded;
            const goal = lies && grounded ? snow.standAt(x, z, 1, y) : 0;
            stand += (goal - stand) * (1 - Math.exp(-dt * 9));
            if (Math.abs(stand) < 1e-4) stand = 0;
            return stand;
        },
    };
}
