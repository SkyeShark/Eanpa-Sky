// What each tier spends on the sky, its reflections and the weather. Terrain,
// buildings, ambient occlusion and local reflections are the same in all three.
//
//   High          clouds for every pixel, every frame
//   Balanced      clouds at half size, every frame
//   Performance   the same clouds in a panorama, a few rows a frame; shadows,
//                 rain, mist and lightning stay live
//
// skySamples   most steps a view ray may take through the clouds
// lightSamples steps from there toward the sun
export function skyQualityPresets(cacheMode = 'all') {
    // Noise lattice for the high sheet as a texture instead of arithmetic.
    const densityCache = cacheMode === 'all' || cacheMode === 'density' ? { size: 128 } : null;
    return {
        high: {
            name: 'high', label: 'High / Insane', fpsTarget: 30,
            skySamples: 200, lightSamples: 10, cloudDiv: 1, cloudShadowResolution: 384, densityCache,
            reflectionBake: { width: 512, height: 256 }, cloudReflectionRefreshSeconds: 10,
            weather: { rainCount: 44000, splashCount: 1100, transitionSeconds: 45, surfaceResolution: 1024, surfaceRefreshHz: 12 },
        },
        balanced: {
            name: 'balanced', label: 'Balanced', fpsTarget: 60,
            skySamples: 160, lightSamples: 10, cloudDiv: 2, cloudShadowResolution: 384, densityCache,
            reflectionBake: { width: 384, height: 192 }, cloudReflectionRefreshSeconds: 16,
            weather: { rainCount: 28000, splashCount: 700, transitionSeconds: 45, surfaceResolution: 768, surfaceRefreshHz: 8 },
        },
        performance: {
            name: 'performance', label: 'Performance', fpsTarget: 120,
            cloudDisplayCapture: { width: 4096, height: 640, bands: 40, refreshSeconds: 9, blendSeconds: 9 },
            skySamples: 180, lightSamples: 10, cloudDiv: 2, cloudShadowResolution: 384, densityCache,
            reflectionBake: { width: 384, height: 192 }, cloudReflectionRefreshSeconds: 16,
            weather: { rainCount: 28000, splashCount: 700, transitionSeconds: 45, surfaceResolution: 768, surfaceRefreshHz: 8 },
        },
    };
}
