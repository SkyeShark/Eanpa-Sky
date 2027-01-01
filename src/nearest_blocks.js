// How near the nearest thing stands, for every block of 8 x 8 pixels and for wider surroundings of it. A ray that is followed over the
// screen (screen_space_trace.js) looks at up to 128 points, one after the other, and over open land nearly all of them hang in empty air.
// As long as it runs in front of everything in a block it cannot meet anything there. So it leaps over the block, or over all around it,
// and finds the very same as with every single look.
//
// The numbers stand in a smaller level of a picture that every material has bound already: a picture of their own would be one too many
// where sixteen are allowed.
//
// The same looks tell which blocks show some of the sky: clouds behind the others need not be worked out (cloudspatial.js). The clouds stand
// in the picture on a shell of their own, and what is farther away than that, a planet say, lies behind them: that is sky as well.
export const BLOCK = 8, LEVEL = Math.log2(BLOCK);
export const AROUND = [4, 1, 0];          // so many blocks on each side: what red, green and blue hold, 72, 24 and 8 pixels wide
export const CLOUD_SHELL = 30000;          // metres from the eye
const BEYOND = CLOUD_SHELL * 0.4;          // (and toward the corners of a wide view that is as far away as this one looks straight ahead)

/**
 * depthNode: the depth of what is on the screen; distanceOf(depth): metres from the eye, more with more depth.
 * into: a target of four numbers a pixel (16 bits are enough), as large as the screen.
 */
export function makeNearestBlocks(T, renderer, { depthNode, distanceOf, into }) {
    const own = new T.RenderTarget(1, 1, { format: T.RGFormat, type: T.FloatType, depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter });
    own.texture.name = 'nearest thing in each block'; own.texture.generateMipmaps = false;
    const count = T.uniform(new T.Vector2(1, 1)).setGroup(T.renderGroup), trust = T.uniform(1), block = T.screenCoordinate.xy.floor();
    const quadOf = (name, fragment) => { const material = new T.NodeMaterial(); Object.assign(material, { name, depthTest: false, depthWrite: false, toneMapped: false, fragmentNode: fragment }); return new T.QuadMesh(material); };
    // (one pixel more on every side: where a ray leaves a block is rounded)
    const nearest = quadOf('nearest thing in each block', T.Fn(() => {
        const size = T.vec2(T.textureSize(depthNode, 0)).toVar(), share = size.div(count), lowest = T.float(1).toVar(), highest = T.float(0).toVar();
        const from = block.mul(share).floor().sub(1).max(0).toVar(), to = block.add(1).mul(share).ceil().add(1).min(size).toVar();
        T.Loop({ start: T.int(from.y), end: T.int(to.y), type: 'int', name: 'row' }, ({ row }) => {
            T.Loop({ start: T.int(from.x), end: T.int(to.x), type: 'int', name: 'column' }, ({ column }) => { const here = T.textureLoad(depthNode, T.ivec2(column, row)).r.toVar(); lowest.assign(T.min(lowest, here)); highest.assign(T.max(highest, here)); });
        });
        return T.vec4(distanceOf(lowest), T.select(highest.greaterThanEqual(1).or(distanceOf(highest).greaterThan(BEYOND)), 1, 0), 0, 1);          // (1: nothing is drawn there)
    })());
    // (a thousandth nearer: numbers of 16 bits are rounded, and never to the wrong side)
    const source = T.texture(own.texture), [far] = AROUND, around = quadOf('nearest thing around each block', T.Fn(() => {
        const found = T.vec3(1e9).toVar(), last = count.sub(1);
        T.Loop({ start: -far, end: far, type: 'int', condition: '<=', name: 'row' }, ({ row }) => {
            T.Loop({ start: -far, end: far, type: 'int', condition: '<=', name: 'column' }, ({ column }) => {
                const away = T.max(T.abs(T.float(row)), T.abs(T.float(column))).toVar(), here = T.textureLoad(source, T.ivec2(block.add(T.vec2(column, row)).clamp(T.vec2(0), last))).r.toVar();
                AROUND.forEach((reach, k) => { const part = 'xyz'[k]; T.If(away.lessThan(reach + 0.5), () => { found[part].assign(T.min(found[part], here)); }); });
            });
        });
        return T.vec4(found.min(65000).mul(0.999).mul(trust), 1);
    })());
    let ready = false;
    return {
        count, own, around: AROUND,
        /** a picture with one texel for each block: red the distance, green 1 where anything of the sky shows */
        get skyIn() { return ready ? own.texture : null; },
        /** 0: every ray looks everywhere (to compare: it finds the same) */
        trust,
        /** Call whenever `into` has got its size, before anything is drawn into it: it takes the levels along then. */
        resize(width, height) {
            ready = width >= 2 * BLOCK && height >= 2 * BLOCK;
            into.texture.mipmaps = ready ? Array.from({ length: LEVEL + 1 }, () => ({})) : [];
            const size = [width, height].map((n) => Math.max(1, n >> LEVEL)); own.setSize(...size); count.value.set(...size);
        },
        /** In a picture's own order: after the depth, before the first ray. (Whoever calls keeps the renderer's state.) */
        render() {
            if (!ready) return;
            renderer.setRenderTarget(own); nearest.render(renderer);
            renderer.setRenderTarget(into, 0, LEVEL); around.render(renderer);
        },
        dispose() { own.dispose(); nearest.material.dispose(); around.material.dispose(); },
    };
}
