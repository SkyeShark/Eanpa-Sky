// The rain below a storm that is still on its way: a slate curtain from its base down to the land.
//
// The sky and every material of a scene ask the same formula how much of it stands before them, so a hill
// fades into the very curtain that hangs behind it. It takes no texture, because materials have none to
// spare, and no steps along the ray, so nothing can show as slices.
//
//   const curtain = makeRainCurtain(T, { front, unit, time });
//   const it = curtain.along(origin, dir, distance);     // { depth, distance, dense, place }
//
// front: x and z the way the storm moves, y where its line is along that, w how much of it stands.
// unit: the size of clouds here against those of the Earth.

/** Metres from a point to the line of the storm, along the way it moves. The line bends over kilometres. */
export const stormLine = (T, front) => (x, z) => {
    const across = x.mul(front.z).sub(z.mul(front.x));
    const bent = T.sin(across.div(5400)).mul(420).add(T.sin(across.div(2300).add(1.7)).mul(190)).add(T.sin(across.div(11900).add(4.1)).mul(560));
    return x.mul(front.x).add(z.mul(front.z)).sub(front.y).add(bent);
};

export function makeRainCurtain(T, { front, unit, time }) {
    const { vec3, float, dot, min, max, clamp, exp, sin, mix, smoothstep } = T, lineAhead = stormLine(T, front);
    const BEGINS = 300;                      // metres behind the line, on Earth
    return {
        /**
         * What a ray meets of it on its first `end` metres. depth: optical; distance: where the most of what is
         * seen of it hangs; dense: 0 in a gap .. 1.2 in the heart of a shaft; place: where that is; inside: 0 for
         * somebody before the storm .. 1 for one who stands in the middle of its rain; way: metres of storm it goes through.
         */
        along(org, dir, end) {
            const slope = dot(dir.xz, front.xz).toVar(), steady = slope.lessThan(0).select(min(slope, -0.02), max(slope, 0.02)).toVar();
            // where the ray crosses the place a little behind the line; the line is bent, so look twice
            const first = lineAhead(org.x, org.z).add(unit.mul(BEGINS)).toVar(), guess = clamp(first.negate().div(steady), 0, end).toVar();
            const crossing = clamp(guess.sub(lineAhead(org.x.add(dir.x.mul(guess)), org.z.add(dir.z.mul(guess))).add(unit.mul(BEGINS)).div(steady)), 0, end).toVar();
            const from = slope.lessThan(0).select(first.lessThan(0).select(float(0), crossing), float(0)).toVar();
            const to = slope.lessThan(0).select(end, first.lessThan(0).select(crossing, float(0))).toVar();
            const way = max(to.sub(from), 0).div(unit).toVar(), at = from.add(min(way.mul(0.5), 700).mul(unit)).toVar();
            // It falls in shafts of every width, from kilometres down to a hundred metres, with gaps between them where the
            // light from beyond the storm shines through. They lean as they fall, and move along with it.
            const place = org.add(dir.mul(at)).toVar(), high = max(place.y, 0).div(unit).toVar();
            const across = place.x.mul(front.z).sub(place.z.mul(front.x)).div(unit).add(high.mul(0.30)).add(time.mul(3)).toVar();
            const broad = sin(across.div(1430).add(sin(across.div(3700)).mul(1.7)).add(0.6)).toVar(), middle = sin(across.div(480).add(broad.mul(1.3)).add(2.1)).toVar();
            const small = sin(across.div(160).add(middle.mul(1.5)).add(sin(across.div(610)).mul(2))).toVar();
            const thread = sin(across.div(52).add(small.mul(1.6)).add(high.div(900))).toVar(), fine = sin(across.div(19).add(thread.mul(2)).add(high.div(260)));
            const dense = clamp(broad.mul(0.42).add(middle.mul(0.24)).add(small.mul(0.13)).add(thread.mul(0.055)).add(fine.mul(0.03)).add(0.52), 0.02, 1.2).toVar();
            return { depth: dense.mul(dense).mul(2.6).add(dense.mul(0.7)).mul(exp(way.div(-2600)).oneMinus()).mul(front.w), distance: at, dense, place, way, inside: smoothstep(0, 3200, first.negate().div(unit)).toVar() };
        },
        /**
         * Its light, for `sky` = the light of the horizon, so it is slate by day and rust under a red star, and as dark as the storm's base above it. The heart
         * of a shaft gets the least, the foot a little from the open land in front. Whoever stands in it sees no
         * dark wall any more: there it is lighter all around, and greyer.
         */
        light: (dense, rise, sky, inside) => mix(sky, mix(sky, vec3(dot(sky, vec3(0.2126, 0.7152, 0.0722))), 0.5).mul(1.7), inside).mul(mix(float(0.20), float(0.082), smoothstep(0.15, 1.0, dense))).mul(exp(max(rise, 0).mul(-10)).mul(0.35).add(0.80)),
    };
}
