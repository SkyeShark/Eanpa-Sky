/**
 * Lays even light from all sides into a hemisphere light, to the last digit as ambient lights would add it.
 *
 * A light more in the scene is other text in the shader of every lit thing: a world that brought ambient lights of its own had
 * all rocks, walls and plants compiled anew. Every light of the list is [colour, strength]. Call it last in a frame, when colours
 * and strength of the hemisphere light have been set; it returns how bright the even light is.
 */
export function layEvenLight(hemi, ...lights) {
    const { color, groundColor } = hemi; let bright = 0;
    color.multiplyScalar(hemi.intensity); groundColor.multiplyScalar(hemi.intensity); hemi.intensity = 1;
    for (const [of, strength] of lights) {
        for (const side of [color, groundColor]) side.setRGB(side.r + of.r * strength, side.g + of.g * strength, side.b + of.b * strength);
        bright += (of.r * 0.2126 + of.g * 0.7152 + of.b * 0.0722) * strength;
    }
    return bright;
}
