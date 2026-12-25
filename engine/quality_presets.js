// What each tier spends on the sky, its reflections and the weather. Terrain,
// buildings, ambient occlusion and local reflections are the same in all three.
//
//   High          clouds for every pixel, every frame
//   Balanced      clouds at half size, every frame
//   Performance   the same clouds in a panorama, a few rows a frame; shadows,
//                 rain, mist and lightning stay live
//
// skySamples   most steps a view ray may take through the clouds
// reflectionBake   the panorama of the sky for the light on the land, in water and metal: a quarter of its width is one
//              side of the filtered cube (256: a puddle shows clouds, not blocks)
// weather.snow the snow with thickness: metres around the viewer and texels of its pictures (about 50
//              bytes each once it has snowed), and its net: smallest cell in metres, squares a side, rings.
//              `limit` (metres), `rate` and `thaw` are the host's; enabled: false leaves only the paint
export function skyQualityPresets() {
    return {
        high: {
            name: 'high', label: 'High / Insane', fpsTarget: 30,
            skySamples: 200, cloudDiv: 1, cloudShadowResolution: 384,
            reflectionBake: { width: 1024, height: 512 }, cloudReflectionRefreshSeconds: 6,
            weather: { rainCount: 44000, splashCount: 1100, transitionSeconds: 45, surfaceResolution: 1024, surfaceRefreshHz: 12,
                snow: { field: { radius: 24, resolution: 1536 }, surface: { cell: 0.04, side: 12, levels: 4 } } },
        },
        balanced: {
            name: 'balanced', label: 'Balanced', fpsTarget: 60,
            skySamples: 160, cloudDiv: 2, cloudShadowResolution: 384,
            reflectionBake: { width: 1024, height: 512 }, cloudReflectionRefreshSeconds: 8,
            weather: { rainCount: 28000, splashCount: 700, transitionSeconds: 45, surfaceResolution: 768, surfaceRefreshHz: 8,
                snow: { field: { radius: 24, resolution: 1280 }, surface: { cell: 0.05, side: 12, levels: 4 } } },
        },
        performance: {
            name: 'performance', label: 'Performance', fpsTarget: 120,
            cloudDisplayCapture: { width: 4096, height: 640, bands: 40, refreshSeconds: 9, blendSeconds: 9 },
            skySamples: 180, cloudDiv: 2, cloudShadowResolution: 384,
            reflectionBake: { width: 512, height: 256 }, cloudReflectionRefreshSeconds: 8,
            weather: { rainCount: 28000, splashCount: 700, transitionSeconds: 45, surfaceResolution: 768, surfaceRefreshHz: 8,
                snow: { field: { radius: 18, resolution: 896 }, surface: { cell: 0.07, side: 8, levels: 4, reach: 18 } } },
        },
    };
}
