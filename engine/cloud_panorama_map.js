// Where a view direction lands in the Performance tier's cloud panorama. There
// are no clouds below the horizon, so the picture holds the upper half of the
// sky only, with more rows near the horizon, where clouds are small and many.
// The capture and the display use these two functions and nothing else.
const LOWEST = -0.6 * Math.PI / 180;            // a little below, for filtering
const SPAN = Math.PI / 2 - LOWEST;
const BEND = 0.72;

/** direction -> uv (v = 1 at the horizon, 0 overhead) */
export const panoramaUV = (T, dir) => {
    const elevation = T.asin(dir.y.clamp(-1, 1)).sub(LOWEST).div(SPAN).clamp(0, 1);
    return T.vec2(T.atan(dir.z, dir.x).div(Math.PI * 2).add(0.5), T.pow(elevation.max(1e-6), BEND).oneMinus());
};

/** uv -> direction */
export const panoramaDirection = (T, uv) => {
    const lon = uv.x.sub(0.5).mul(Math.PI * 2);
    const lat = T.pow(uv.y.oneMinus().clamp(1e-6, 1), 1 / BEND).mul(SPAN).add(LOWEST);
    return T.vec3(T.cos(lat).mul(T.cos(lon)), T.sin(lat), T.cos(lat).mul(T.sin(lon)));
};

/** angle of one texel, for the cloud's level of detail */
export const panoramaPixel = (width, height) => Math.max(Math.PI * 2 / width, SPAN / height * 0.8);
