// Snow as paint: projected from above on every surface the sky can see, whatever its shape. It needs
// no mesh. It is there from the first flakes on, lies on steep, narrow and small things that carry no
// cushion, and goes on below the sheet with thickness (snow_surface.js) and beyond its reach. Both have
// the same relief, the same colour and the same light, so one passes into the other without a line.
//
//   const paint = makeSnowPaint(THREE, { shading, cover, pixelWorldScale, echo });
//   const lies = paint.lies({ open, gate, left });      // vec4: x y slope of the snow, z how deep a dimple is, w how much covers the ground
//   material.colorNode = mix(colour, paint.colour(lies), lies.w);
//   material.normalNode = normalize(mix(normal, paint.normal(lies), lies.w));
//   paint.light(material, lies);
//   paint.coat(material, { open });                     // all of it at once, for a standard node material
//
// shading: snow_shading.js. cover: uniform, how far the snow has closed (0..1). open: how much of the
// sky a place sees. gate, left: 0 where a mesh wants none, or where it was trodden to the ground.
import { snowShading } from './snow_shading.js';

export function makeSnowPaint(T, { shading = snowShading(T), cover, pixelWorldScale, echo = 1, wind = null } = {}) {
    const { Fn, If, float, vec2, vec3, vec4, mix, clamp, smoothstep, sqrt, abs, max, dot, length, normalize, positionWorld, cameraPosition, normalWorldGeometry } = T;
    const { noise } = shading;
    // Metres of ground that one pixel covers, longer where it is seen at a low angle.
    const footprint = () => {
        const away = positionWorld.sub(cameraPosition), far = length(away);
        return far.mul(pixelWorldScale).div(sqrt(clamp(abs(dot(away, normalWorldGeometry)).div(max(far, 0.01)), 0.02, 1)));
    };
    const seen = (size, foot) => smoothstep(size * 0.16, size * 0.5, foot).oneMinus();
    const windy = wind ? clamp(length(wind).div(9), 0, 1) : float(0);

    // It fills the hollows first, while tufts and stones stand out of it. The steeper a surface, the less
    // holds on to it: at 45 degrees it is closed, at 60 it lies in patches and streaks where the rest has
    // slid off, near 75 only a dusting is left. Without snow all this costs nothing.
    const lies = ({ open = () => float(1), gate = float(1), left = () => float(1) } = {}) => Fn(() => {
        const out = vec4(0).toVar(), n = normalWorldGeometry.toVar(), up = n.y.toVar();
        If(cover.greaterThan(0.002).and(up.greaterThan(0.08)), () => {
            const at = positionWorld.xz.toVar(), foot = footprint().toVar();
            const mid = seen(0.6, foot).toVar(), close = seen(0.10, foot).toVar(), closest = seen(0.045, foot).toVar();
            // Each size is turned against the others, or the squares of the noise show.
            const turn = (v, c, s) => vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));
            const holds = smoothstep(0.24, 0.72, up).toVar(), flat = smoothstep(0.55, 0.80, up).toVar();
            const heap = noise(turn(at, 0.96, -0.28).mul(1.7), float(41)).x.toVar(), tuft = float(0.5).toVar(), blade = float(0.5).toVar(), streak = float(0.5).toVar();
            If(foot.lessThan(0.05), () => {
                tuft.assign(noise(turn(at, 0.6, 0.8).mul(9.3), float(42)).x); blade.assign(noise(turn(at, 0.28, -0.96).mul(23), float(43)).x);
                // On a steep face the pattern lies in the face: patches a little longer than wide, down the slope.
                If(flat.lessThan(0.999), () => {
                    const w = n.x.mul(n.x).div(max(n.x.mul(n.x).add(n.z.mul(n.z)), 1e-4)).toVar(), y = positionWorld.y;
                    const face = (along, down, c, s, seed, by) => {
                        const on = (v, more) => noise(turn(vec2(v, y), c, s).mul(vec2(along, down)).add(by), float(seed + more)).toVar();
                        return mix(on(at.x, 0), on(at.y, 1), w).toVar();
                    };
                    const wide = face(7.5, 4, 0.94, 0.34, 44, vec2(0)), mean = face(19, 11, 0.87, -0.5, 46, wide.yz.mul(0.5)), fine = face(47, 31, 0.6, 0.8, 48, mean.yz.mul(0.4));
                    streak.assign(wide.x.mul(0.42).add(mean.x.mul(0.33)).add(mix(float(0.5), fine.x, closest).mul(0.25)));
                });
            });
            const drift = noise(turn(at, 0.8, 0.6).mul(0.31), float(40)).x;
            const level = drift.mul(0.42).add(mix(float(0.5), heap, mid).mul(0.33)).add(mix(float(0.5), tuft, close).add(mix(float(0.5), blade, closest)).mul(0.125));
            const ground = mix(mix(float(0.5), streak, close), level, flat).toVar();
            const reaches = mix(float(-0.14), float(1.0), cover.mul(mix(holds, float(1), smoothstep(0.66, 0.74, up)))).toVar(), soft = mix(float(0.07), float(0.12), flat);
            const covers = smoothstep(ground.sub(soft), ground.add(soft), reaches).toVar();
            If(covers.greaterThan(0.002), () => {
                const relief = shading.relief(at, foot, float(0), windy).toVar(), thick = smoothstep(0.5, 1, covers.mul(cover)).toVar();
                out.assign(vec4(relief.xy.mul(flat.mul(0.8).add(0.2)).mul(thick.mul(0.8).add(0.2)), relief.z.mul(thick).mul(flat), covers.mul(open()).mul(gate).mul(left(positionWorld))));
            });
        });
        return out;
    })().toVar();
    const colour = (l) => shading.colour({ depth: float(0.2), hollow: clamp(l.z.mul(0.4), 0, 1) }).mul(echo);
    /** in view space */
    const normal = (l) => shading.normal(l.xy, normalWorldGeometry);
    const light = (material, l) => shading.light(material, { share: l.w, dip: l.z, footprint: footprint() });
    const coat = (material, options = {}) => {
        const l = lies(options), snow = l.w, base = vec4(material.colorNode ?? T.materialColor);
        const rough = material.roughnessNode ?? T.materialRoughness, metal = material.metalnessNode ?? T.materialMetalness, facing = material.normalNode ?? T.materialNormal;
        material.colorNode = vec4(mix(base.rgb, colour(l), snow), base.a);
        material.roughnessNode = mix(rough, shading.roughness, snow);
        material.metalnessNode = mix(metal, shading.metalness, snow);
        material.normalNode = normalize(mix(facing, normal(l), snow));
        light(material, l);
        material.needsUpdate = true;
        return l;
    };
    return { lies, colour, normal, light, roughness: shading.roughness, coat };
}
