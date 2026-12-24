// What several checks of the look page need: a picture as numbers, and how far two of them differ.

/** The page's own canvas as 0..255 numbers, the way a visitor sees it, after one more frame. */
export function makeCamera(look) {
    const { width, height } = look.renderer.domElement, canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d', { willReadFrequently: true });
    return { width, height, async take(step = 0) {
        await look.step(step, 1);
        const bitmap = await createImageBitmap(look.renderer.domElement);
        ctx.drawImage(bitmap, 0, 0); bitmap.close();
        return ctx.getImageData(0, 0, width, height).data;
    } };
}

/**
 * One scene or object alone, as light before tone mapping: `await painter.paint(object)` gives
 * width x height x RGBA. The target is like the clouds' own, so nothing is compiled anew for them.
 */
export function makePainter({ T, renderer, camera }, width = 256, height = 144) {
    const target = new T.RenderTarget(width, height, { type: T.HalfFloatType, depthBuffer: false });
    return { width, height, async paint(object) {
        const saved = T.RendererUtils.saveRendererState(renderer), shadows = renderer.shadowMap.enabled;
        await new Promise(requestAnimationFrame);
        try {
            renderer.shadowMap.enabled = false; renderer.setMRT(null); renderer.setRenderTarget(target); renderer.setClearColor(0, 0);
            await renderer.renderAsync(object, camera);
            const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
            // rows of a copied texture are padded to 256 bytes
            const row = data.length === width * height * 4 ? width * 4 : Math.ceil(width * 8 / 256) * 128, out = new Float32Array(width * height * 4);
            for (let y = 0; y < height; y++) for (let x = 0; x < width * 4; x++) out[y * width * 4 + x] = T.DataUtils.fromHalfFloat(data[y * row + x]);
            return out;
        } finally { renderer.shadowMap.enabled = shadows; T.RendererUtils.restoreRendererState(renderer, saved); }
    }, dispose() { target.dispose(); } };
}

/** mean and largest difference of one channel (0..3), or of the three colours */
export function difference(a, b, channel = null) {
    let sum = 0, most = 0, n = 0;
    for (let i = 0; i < a.length; i++) {
        if (channel === null ? i % 4 === 3 : i % 4 !== channel) continue;
        const d = Math.abs(a[i] - b[i]); sum += d; most = Math.max(most, d); n++;
    }
    return { mean: sum / n, most };
}
/** how alike two pictures are in where they are bright and dark, -1..1 */
export function likeness(a, b, channel = 1) {
    let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let i = channel; i < a.length; i += 4) { n++; sa += a[i]; sb += b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; ab += a[i] * b[i]; }
    return (ab / n - sa / n * sb / n) / Math.sqrt(Math.max(1e-12, (aa / n - (sa / n) ** 2) * (bb / n - (sb / n) ** 2)));
}
/** collects the parts of a check: add(name, pass, numbers) */
export function makeList() {
    const checks = [], round = (v) => typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(4)) : v;
    return { checks, add(name, pass, more = {}) { checks.push({ name, pass: !!pass, ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, round(v)])) }); },
        get result() { return { pass: checks.length > 0 && checks.every((c) => c.pass), checks }; } };
}
