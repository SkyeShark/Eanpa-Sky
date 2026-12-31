// The soft border of a shadow, without noise. three looks at the shadow map five times, on a disc that is turned by another angle in every pixel:
// up close that shows as a grid of dots along every border. Here it is looked at four times, always at the same places. The map gives a look between
// four texels as their mixture, and with the right places and weights these four add up to a tent three texels wide: a ramp as even as its texels allow.
//
//   sun.shadow.filterNode = softShadow(THREE, sun.shadow);          // for suns and spots; before the materials are compiled
export function tent(T, at, size, lit) {
    const { vec2, floor } = T, p = at.mul(size).add(0.5).toVar(), base = floor(p).toVar(), s = p.sub(base).toVar();
    // Along one axis: the texel before, the one below and the one after weigh 1 - s, 1 (twice) and s, and each look takes two neighbours of them.
    const w0 = s.mul(-2).add(3).toVar(), w1 = s.mul(2).add(1).toVar();
    const a = s.negate().add(2).div(w0).sub(1.5).add(base).div(size).toVar(), b = s.div(w1).add(0.5).add(base).div(size).toVar();
    return lit(a).mul(w0.x.mul(w0.y)).add(lit(vec2(b.x, a.y)).mul(w1.x.mul(w0.y))).add(lit(vec2(a.x, b.y)).mul(w0.x.mul(w1.y))).add(lit(b).mul(w1.x.mul(w1.y))).div(16);
}

export function softShadow(T, shadow) {
    const size = T.reference('mapSize', 'vec2', shadow).setGroup(T.renderGroup);          // (one number for all materials)
    return T.Fn(({ depthTexture, shadowCoord, depthLayer }) => tent(T, shadowCoord.xy, size, (uv) => { const map = T.texture(depthTexture, uv); return (depthTexture.isArrayTexture ? map.depth(depthLayer) : map).compare(shadowCoord.z); }));
}
