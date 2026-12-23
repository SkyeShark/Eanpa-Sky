// A screen shows 256 steps per colour. Fog, night and storm skies change more
// slowly than that, so each step becomes a visible ring. Half a step of fixed
// noise, added after tone mapping, breaks the rings and is itself too small to see.
export function ditherToScreen(T, displayNode) {
    const color = T.vec4(displayNode);
    const p = T.screenCoordinate.xy.floor();
    const hash = (x, y) => T.fract(T.fract(p.x.mul(x).add(p.y.mul(y))).mul(52.9829189));
    // two hashes make a triangle: the error no longer follows the brightness
    const noise = hash(0.06711056, 0.00583715).add(hash(0.00583715, 0.06711056)).sub(1).div(255);
    return T.vec4(color.rgb.add(noise), color.a);
}
