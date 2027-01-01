// A local rain-direction depth/normal field shared by precipitation and wetness.
// Call prepareFrame before rendering the world, in the host's serialized frame.
// It includes off-screen roofs and ordinary/instanced/skinned opaque geometry.
export function makeRainSurfaceField(T3, scene, options = {}) {
    const { uniform, Fn, vec2, vec3, vec4, float, texture, clamp, mix, normalize } = T3;
    const radius = Math.max(48, options.radius ?? 72);
    const resolution = Math.max(128, Math.min(2048, options.resolution ?? 768));
    const span = Math.max(256, options.verticalSpan ?? 512);
    const texelMeters = radius * 2 / resolution;
    const camera = new T3.OrthographicCamera(-radius, radius, radius, -radius, 0.1, span);
    camera.up.set(0, 0, -1);
    const target = new T3.RenderTarget(resolution, resolution, {
        type: T3.UnsignedByteType, minFilter: T3.NearestFilter, magFilter: T3.NearestFilter,
        generateMipmaps: false, depthBuffer: true, samples: 0,
    });
    target.texture.name = 'rain-surface-world-normal';
    target.texture.colorSpace = T3.NoColorSpace;
    target.depthTexture = new T3.DepthTexture(resolution, resolution, T3.FloatType);
    target.depthTexture.name = 'rain-surface-depth';
    target.depthTexture.minFilter = target.depthTexture.magFilter = T3.NearestFilter;
    const u = {
        enabled: uniform(0),
        viewProjection: uniform(new T3.Matrix4()),
        inverseViewProjection: uniform(new T3.Matrix4()),
        sourceDirection: uniform(new T3.Vector3(0, 1, 0)),
        depthBias: uniform(0.06 / span),
        depthScale: uniform(span),
        // (a number of its own and not written into the shaders: so they are the same in every quality, and none is compiled again for another)
        texels: uniform(resolution),
    };
    // One projection serves every receiver during a render pass. Keeping
    // these matrices in each object's uniform buffer repeated the same work.
    for(const node of Object.values(u))node.setGroup(T3.renderGroup);
    const depth = texture(target.depthTexture,T3.screenUV);
    const normals = texture(target.texture,T3.screenUV);
    // Steps lower than the snow is deep lie in it and make a slope. Where snow is only paint, treads and risers would each be lit as what
    // they are: stripes, and farther off a shimmer. So while snow lies the picture of normals is made once more: how the land slopes over
    // a metre and a half to either side, as far as it goes on without a jump higher than that snow. (Nobody reads a texture more: this
    // one takes the place of the other, and is read as that one is, without a filter.)
    const eased = new T3.RenderTarget(resolution, resolution, { type: T3.UnsignedByteType, minFilter: T3.NearestFilter, magFilter: T3.NearestFilter, generateMipmaps: false, depthBuffer: false, samples: 0 });
    eased.texture.name = 'rain-surface-eased-normal'; eased.texture.colorSpace = T3.NoColorSpace;
    // (steps meet the texels in ever another way: a straight line through seventeen of them hardly feels it)
    const buried = uniform(0), easeState = {}, REACH = Math.max(4, Math.min(8, Math.round(1.5 / texelMeters))); let easedFor = 0, easeQuad = null;
    const easing = () => Fn(() => {
        const here = T3.screenUV, seen = texture(target.texture, here).level(0).toVar(), own = seen.rgb.mul(2).sub(1).toVar(), top = texture(target.depthTexture, here).level(0).r.toVar(), slope = vec2(0).toVar(), reached = float(REACH * 2).toVar();
        for (const [axis, way] of [['x', vec2(1, 0)], ['y', vec2(0, 1)]]) {
            // a straight line through what can be reached: places, their squares, heights, heights by place
            const n = float(1).toVar(), at = vec2(0).toVar(), high = vec2(0).toVar();
            for (const side of [-1, 1]) {
                const whole = float(1).toVar(), before = top.toVar();
                for (let k = 1; k <= REACH; k++) {
                    const next = texture(target.depthTexture, here.add(way.mul(side * k / resolution))).level(0).r.toVar();
                    whole.mulAssign(T3.step(T3.abs(next.sub(before)).mul(span - 0.1), T3.max(buried.mul(1.08), 0.05))); before.assign(next);
                    n.addAssign(whole); at.addAssign(vec2(side * k, k * k).mul(whole)); high.addAssign(vec2(1, side * k).mul(top.sub(next)).mul(whole));
                }
            }
            reached.assign(T3.min(reached, n));
            slope[axis].assign(n.mul(high.y).sub(at.x.mul(high.x)).div(T3.max(n.mul(at.y).sub(at.x.mul(at.x)), 1)).mul((span - 0.1) / texelMeters));
        }
        // (A steep face stays what it is, unless the land goes on far enough to either side: then it is only the rounded nose of a step.)
        const other = T3.smoothstep(0.10, 0.25, T3.length(slope.add(own.xz.div(T3.max(own.y, 0.1))))).mul(T3.max(T3.step(0.6, own.y), T3.step(7, reached)));
        return vec4(normalize(mix(own, normalize(vec3(slope.x.negate(), 1, slope.y.negate())), other)).mul(0.5).add(0.5), seen.a);
    })();
    /** deep: metres of snow; looked: the land has just been drawn anew */
    const ease = (renderer, deep, looked, warm) => {
        if (!(deep > 0.05) && !warm) { if (easedFor) { easedFor = 0; normals.value = target.texture; eased.dispose(); } return; }
        if (!looked && !warm && Math.abs(deep - easedFor) < Math.max(0.01, easedFor * 0.08)) return;
        if (!easeQuad) {
            const material = new T3.MeshBasicNodeMaterial({ toneMapped: false, fog: false, depthTest: false, depthWrite: false });
            material.name = 'rain-surface: steps under snow'; material.fragmentNode = easing(); easeQuad = new T3.QuadMesh(material);
        }
        T3.RendererUtils.saveRendererState(renderer, easeState);
        try { renderer.setMRT(null); renderer.setRenderObjectFunction(null); renderer.setScissorTest(false); renderer.setRenderTarget(eased); buried.value = deep; easeQuad.render(renderer); }
        finally { T3.RendererUtils.restoreRendererState(renderer, easeState); }
        if (deep > 0.05) { easedFor = deep; normals.value = eased.texture; }
    };
    const project = Fn(([world]) => {
        const clip = u.viewProjection.mul(vec4(world, 1));
        return vec3(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5)), clip.z);
    });
    const inBounds = (p) => p.x.greaterThan(0.001).and(p.x.lessThan(0.999))
        .and(p.y.greaterThan(0.001)).and(p.y.lessThan(0.999))
        .and(p.z.greaterThan(0)).and(p.z.lessThan(1));
    /** leaves: 1 if they hide nothing. Rain drips from a crown; snow finds its way past it. */
    const visibilityAt = Fn(([world, biasMeters, leaves = float(0)]) => {
        const p = project(world).toVar();
        const sampleUV = T3.floor(p.xy.mul(u.texels)).add(0.5).div(u.texels);
        const d = depth.sample(sampleUV).level(0).r.toVar();
        const seen = normals.sample(sampleUV).level(0).toVar(), n = normalize(seen.rgb.mul(2).sub(1).add(vec3(0, 0.00001, 0)));
        const hit = u.inverseViewProjection.mul(vec4(sampleUV.x.mul(2).sub(1),
            float(1).sub(sampleUV.y.mul(2)), d, 1));
        // Compare against the captured surface plane, not its texel-centre
        // depth. The old comparison classified opposite halves of a sloping
        // texel as wet/dry, revealing a square grid in glossy flashlight pools.
        const separation = T3.dot(world.sub(hit.xyz.div(hit.w)), n);
        const exposed = T3.max(T3.smoothstep(biasMeters.negate().sub(0.025),
            biasMeters.negate().add(0.025), separation), leaves.mul(seen.a.oneMinus()));
        const border = T3.max(T3.abs(p.x.sub(.5)),T3.abs(p.y.sub(.5))).mul(2);
        const weight = T3.smoothstep(.85,1,border).oneMinus();
        // The field is intentionally local. Outside it retain the host's
        // normal weather response rather than drawing a moving dry square.
        return mix(float(1), exposed, inBounds(p).and(d.lessThan(.99999)).select(u.enabled.mul(weight), 0));
    });
    /** For snow. It is judged more kindly than rain: what lies less than half a metre below its surroundings is open (on uneven
     *  land the finer rule left streaks of bare ground in deep snow), and it finds its way past leaves and past whatever is
     *  narrower than some sixty centimetres: a bough, a wire, a rail.
     *  A steep face is asked a step before it: that is the ground it rises from.
     *  x: 1 where the sky sees the place, y: metres above the ground there; a thousand where nobody knows, or where it is no
     *  ground but an eave or a narrow ledge, with the land far below just beyond it. z w: how the land slopes there by x and by
     *  z, steps that lie in the snow as the slope they make; where nobody knows, as the thing itself, a steep face as level ground. */
    const snowAt = Fn(([place, normal]) => {
        const steep = T3.smoothstep(0.45, 0.75, normal.y).oneMinus().toVar(), out = vec3(normal.x, 0, normal.z).div(T3.max(T3.length(normal.xz), 0.1)).mul(steep).toVar();
        const world = place.add(out.mul(0.16)).toVar(), p = project(world).toVar(), at = T3.floor(p.xy.mul(u.texels)).add(0.5).div(u.texels).toVar();
        const spotAt = (uv) => u.inverseViewProjection.mul(vec4(uv.x.mul(2).sub(1), float(1).sub(uv.y.mul(2)), depth.sample(uv).level(0).r, 1)).xyz, heightAt = (uv) => spotAt(uv).y;
        const d = depth.sample(at).level(0).r.toVar(), seen = normals.sample(at).level(0).toVar();
        const hit = u.inverseViewProjection.mul(vec4(at.x.mul(2).sub(1), float(1).sub(at.y.mul(2)), d, 1)).toVar(), away = world.sub(hit.xyz.div(hit.w)).toVar();
        const open = T3.max(T3.smoothstep(-0.525, -0.475, T3.dot(away, normalize(seen.rgb.mul(2).sub(1).add(vec3(0, 0.00001, 0))))), seen.a.oneMinus()).toVar();
        // (The highest ground right beside it that is no higher than the place. Level ground alone: this picture is taken along the way the snow falls, so in wind it
        // shows walls too, and a wall a little farther down is no ground that this one stands on.)
        const foot = float(-1e5).toVar();
        T3.If(open.lessThan(0.99), () => {
            for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const beside = clamp(at.add(vec2(x, y).mul(0.32 / (radius * 2))), 0, 1).toVar(), high = heightAt(beside).toVar();
                open.assign(T3.max(open, T3.smoothstep(0.475, 0.525, high.sub(world.y)).oneMinus())); foot.assign(T3.max(foot, high.lessThan(world.y.add(0.06)).and(normals.sample(beside).level(0).g.greaterThan(0.94)).select(high, -1e5)));
            }
        });
        const above = away.y.toVar(), n = seen.rgb.mul(2).sub(1).toVar(), tilt = n.xz.div(T3.max(n.y, 0.3)).toVar();
        T3.If(steep.greaterThan(0.5), () => {
            const farther = clamp(project(place.add(out.mul(0.5))).xy, 0, 1).toVar();
            // Beside a flight of steps the snow's line on a wall runs straight: as the land slopes along it, through the mean of half a step to
            // either side. (Along the wall only: before a riser the ground is its tread and no slope.)
            const along = vec2(out.z, out.x.negate()).toVar(), leans = T3.dot(tilt, along).toVar(); above.addAssign(leans.mul(T3.dot(away.xz, along)));
            for (const s of [0.15, -0.15]) {
                const beside = spotAt(T3.floor(clamp(project(world.add(vec3(along.x, 0, along.y).mul(s))).xy, 0, 0.999).mul(u.texels)).add(0.5).div(u.texels)).toVar();
                const less = world.y.sub(beside.y).add(leans.mul(T3.dot(world.xz.sub(beside.xz), along))).sub(above).toVar(); above.addAssign(less.mul(T3.step(T3.abs(less), 0.3)).mul(0.25));
            }
            above.addAssign(T3.step(0.72, world.y.sub(away.y).sub(heightAt(farther))).mul(1000));
            // The narrow side of a rib looks along its wall, and a step before it the wall itself stands: then the ground beside that counts. (Left out, every rib had a
            // black slit in the white at its foot.)
            // (At its foot alone: higher up nobody knows, as before. Not on a ledge with the land far below just beyond it: that is no ground either. And only where the picture was taken from straight above: in rain it leans with
            // the wind, shows whole walls, and what lies beside a place in it does not lie beside it in the world.)
            T3.If(u.sourceDirection.y.greaterThan(0.9999).and(away.y.lessThan(-0.06)).and(foot.greaterThan(-1e4)).and(foot.sub(heightAt(farther)).lessThan(0.72)).and(world.y.sub(foot).lessThan(0.72)), () => { above.assign(world.y.sub(foot)); tilt.assign(vec2(0)); });
        });
        const weight = T3.smoothstep(.85, 1, T3.max(T3.abs(p.x.sub(.5)), T3.abs(p.y.sub(.5))).mul(2)).oneMinus();
        const known = inBounds(p).and(d.lessThan(.99999)).select(u.enabled.mul(weight), 0).toVar();
        const leans = mix(normal.xz.mul(T3.step(0.6, normal.y)).div(T3.max(normal.y, 0.6)), tilt, T3.step(0.5, known));          // (both change at one place: a slope that fades sooner than the height would let a steep face count as buried)
        return vec4(mix(float(1), open, known), mix(float(1000), above, T3.step(0.5, known)), leans.negate());
    });
    const impactAt = Fn(([world]) => {
        const p = project(world).toVar();
        const sampleUV = T3.floor(p.xy.mul(u.texels)).add(0.5).div(u.texels);
        const d = depth.sample(sampleUV).level(0).r.toVar();
        const clip = vec4(sampleUV.x.mul(2).sub(1), float(1).sub(sampleUV.y.mul(2)), d, 1);
        const hit = u.inverseViewProjection.mul(clip);
        const n = normalize(normals.sample(sampleUV).level(0).rgb.mul(2).sub(1).add(vec3(0, 0.00001, 0)));
        // Depth belongs to the texel center. Intersect the requested rain ray
        // with that small surface plane, avoiding stair-stepped splash heights
        // and floating rings on sloping roofs between capture texels.
        const travel = T3.dot(hit.xyz.div(hit.w).sub(world), n)
            .div(T3.max(T3.dot(n, u.sourceDirection), 0.04));
        return vec4(world.add(u.sourceDirection.mul(travel)),
            inBounds(p).and(d.lessThan(0.99999)).select(u.enabled, 0));
    });
    const normalAt = Fn(([world]) => {
        const p = project(world);
        return normalize(normals.sample(p.xy).level(0).rgb.mul(2).sub(1).add(vec3(0, 0.00001, 0)));
    });
    const materials = new Map();
    const sourceDisposals = new Map();
    const sourceVersions = new Map();
    const invisible = new T3.MeshBasicNodeMaterial({ visible: false });
    const changes = [], levels = [];
    const center = new T3.Vector3();
    const lastCenter = new T3.Vector3(Infinity, Infinity, Infinity);
    const direction = new T3.Vector3(0, 1, 0);
    const lastDirection = new T3.Vector3(0, 1, 0);
    const rendererState = {}, sceneState = {};
    let lastUpdate = -Infinity, lastLook = -Infinity, stood = null, disposed = false;
    const stats = { updates: 0, resolution, radiusMeters: radius, refreshHz: options.refreshHz ?? 8,
        occluderMeshes: 0, captureMaterials: 0, enabled: false, lastUpdateSeconds: null };

    const captureMaterial = (source) => {
        if (!source || source.visible === false || (source.transparent && !source.alphaTest
            && source.userData?.rainOccluder !== true)) return null;
        let material = materials.get(source);
        if (material && sourceVersions.get(source) === source.version) return material;
        if (material) sourceDisposals.get(source)();
        const roots = options.getMaterialRoots?.(source) ?? source;
        material = new T3.MeshBasicNodeMaterial({ side: T3.DoubleSide, fog: false, toneMapped: false });
        material.name = `rain-occluder:${source.name || source.type}`;
        material.colorNode = T3.normalWorld.mul(0.5).add(0.5);
        material.positionNode = source.userData?.rainCapturePositionNode ?? source.positionNode ?? null;
        material.vertexNode = source.vertexNode ?? null;
        // (three's plain materials know no nodes: what a source does not have keeps its default)
        const take = (...keys) => { for (const key of keys) if (source[key] !== undefined) material[key] = source[key]; };
        take('displacementMap', 'displacementScale', 'displacementBias', 'maskNode');
        if (source.alphaTest > 0 || source.alphaTestNode) {
            // Retain cutout silhouettes, without evaluating a PBR light model
            // or the wet RGB graph while capturing the field itself.
            take('map', 'alphaMap', 'alphaTest', 'alphaTestNode');
            material.opacityNode = roots.opacityNode ?? (roots.colorNode ? vec4(roots.colorNode).a : null);
        }
        // (leaves are marked in the fourth channel)
        if (source.alphaTest > 0 || source.alphaTestNode || source.userData?.snowSoft) material.outputNode = vec4(T3.output.rgb, 0);
        materials.set(source, material);
        sourceVersions.set(source, source.version);
        const release = () => {
            material.dispose();
            materials.delete(source);
            sourceVersions.delete(source);
            sourceDisposals.delete(source);
            source.removeEventListener('dispose', release);
            stats.captureMaterials = materials.size;
        };
        sourceDisposals.set(source, release);
        source.addEventListener('dispose', release);
        stats.captureMaterials = materials.size;
        return material;
    };
    const excluded = (object) => {
        for (let p = object; p && p !== scene; p = p.parent) {
            if (p.isCamera || p.userData.noRainOcclusion || p.userData.firstPersonViewmodel
                || p.userData.noSupportCheck || p.renderOrder < -90) return true;
        }
        return false;
    };

    /** Where things stand, as one number. (Instanced ones are land and plants, as a rule, and a host may pack them anew for every view.) */
    const standing = (visitor) => {
        let n = 0; const add = (v) => { n = (Math.imul(n ^ Math.round(v * 256), 16777619) + 40503) | 0; };
        scene.traverseVisible((object) => {
            if (object.isLOD && object.autoUpdate) object.update(visitor);
            if (!object.isMesh || object.isInstancedMesh || excluded(object)) return;
            const e = object.matrixWorld.elements; add(object.id); for (const k of [0, 2, 5, 8, 10, 12, 13, 14]) add(e[k]);
            if (object.isSkinnedMesh) for (const { matrixWorld: { elements: b } } of object.skeleton.bones) { add(b[12]); add(b[13]); add(b[14]); }
        });
        return n;
    };

    return {
        uniforms: u, target, camera, stats, project, visibilityAt, snowAt, impactAt, normalAt,
        invalidate() { lastUpdate = lastLook = -Infinity; },
        /** snow: metres of it that lie, seen from straight above */
        async prepareFrame(renderer, viewCamera, { time = 0, active = true, wind, fallSpeed = 9, force = false, still = false, snow = 0 } = {}) {
            if (disposed || !viewCamera || (!active && !force)) return false;
            direction.set(-(wind?.x ?? 0), Math.max(1, fallSpeed), -(wind?.z ?? 0)).normalize();
            viewCamera.getWorldPosition(center);
            center.x = Math.round(center.x / texelMeters) * texelMeters;
            center.z = Math.round(center.z / texelMeters) * texelMeters;
            // Continuous Y following would shift every world sample during a
            // jump. Quantize it too, with generous room above and below.
            center.y = Math.round(center.y / 8) * 8;
            // Captures refresh moving geometry, but ordinary walking should
            // not resample every static roof/terrain edge at that lower rate.
            // Retain a world-stable footprint until the viewer uses its guard.
            const recenter = !u.enabled.value || center.distanceToSquared(lastCenter) > (radius * .2) ** 2;
            if (!recenter) center.copy(lastCenter);
            if (!force && u.enabled.value && time >= lastUpdate && !recenter && direction.dot(lastDirection) > 0.999) {
                ease(renderer, snow, false);
                if (time - lastLook < 1 / stats.refreshHz) return false;
                lastLook = time;
                // While nothing falls the same land would be drawn again and again: only when something has moved,
                // and every two seconds for what moves in a shader alone.
                if (still && time - lastUpdate < 2 && standing(viewCamera) === stood) return false;
            }
            camera.coordinateSystem = renderer.coordinateSystem;
            const oldProjection=u.viewProjection.value.clone();
            const oldInverse=u.inverseViewProjection.value.clone();
            const oldDirection=u.sourceDirection.value.clone();
            camera.position.copy(center).addScaledVector(direction, span * 0.5);
            camera.lookAt(center);
            camera.updateProjectionMatrix();
            camera.updateMatrixWorld(true);
            u.viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
            u.inverseViewProjection.value.copy(u.viewProjection.value).invert();
            u.sourceDirection.value.copy(direction);
            T3.RendererUtils.saveRendererState(renderer, rendererState);
            T3.RendererUtils.saveSceneState(scene, sceneState);
            const shadowEnabled = renderer.shadowMap.enabled;
            try {
                stats.occluderMeshes = 0;
                scene.traverseVisible((object) => {
                    if (object.isLOD && object.autoUpdate) { object.update(viewCamera); object.autoUpdate = false; levels.push(object); }     // (the level the visitor sees)
                    if (!object.isMesh && !object.isLine && !object.isPoints && !object.isSprite) return;
                    const original = object.material;
                    if (!object.isMesh || excluded(object)) {
                        changes.push([object, original, object.visible]);
                        object.visible = false;
                        return;
                    }
                    const captured = Array.isArray(original)
                        ? original.map(captureMaterial) : captureMaterial(original);
                    changes.push([object, original, object.visible]);
                    if (!captured || (Array.isArray(captured) && captured.every(m => !m))) object.visible = false;
                    else {
                        // Invisible group materials preserve geometry group
                        // indices when a mesh mixes glass and opaque parts.
                        object.material = Array.isArray(captured) ? captured.map(m => m ?? invisible) : captured;
                        stats.occluderMeshes++;
                    }
                });
                scene.background = scene.backgroundNode = scene.overrideMaterial = null;
                renderer.shadowMap.enabled = false;
                renderer.setRenderObjectFunction(null);
                renderer.setMRT(null);
                renderer.setRenderTarget(target);
                renderer.setClearColor(0x000000, 0);
                renderer.setScissorTest(false);
                renderer.autoClear = true;
                await renderer.renderAsync(scene, camera);
                ease(renderer, snow, true, force);
                u.enabled.value = 1;
                lastUpdate = lastLook = time; stood = still ? standing(viewCamera) : null;
                lastCenter.copy(center);
                lastDirection.copy(direction);
                stats.updates++;
                stats.enabled = true;
                stats.lastUpdateSeconds = time;
            } catch(error) {
                u.viewProjection.value.copy(oldProjection);
                u.inverseViewProjection.value.copy(oldInverse);
                u.sourceDirection.value.copy(oldDirection);
                throw error;
            } finally {
                for (const [object, material, visible] of changes) {
                    object.material = material;
                    object.visible = visible;
                }
                for (const lod of levels) lod.autoUpdate = true;
                changes.length = levels.length = 0;
                renderer.shadowMap.enabled = shadowEnabled;
                T3.RendererUtils.restoreSceneState(scene, sceneState);
                T3.RendererUtils.restoreRendererState(renderer, rendererState);
            }
            return true;
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            u.enabled.value = 0;
            for (const material of materials.values()) material.dispose();
            for (const [source, release] of sourceDisposals) source.removeEventListener('dispose', release);
            materials.clear();
            sourceDisposals.clear();
            sourceVersions.clear();
            invisible.dispose(); easeQuad?.material.dispose();
            target.dispose(); eased.dispose();
        },
    };

}
