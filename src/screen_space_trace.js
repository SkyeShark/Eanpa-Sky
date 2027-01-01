// Screen-space radiance transport shared by native material lighting lobes.
// Continuous-depth intersection: Tomasz Stachowiak (2023),
// https://gist.github.com/h3r2tic/9c8356bdaefbe80b1a22ae0aaee192db
// Perspective ray projection adapted from Three.js SSRNode (MIT).
import { textureSize, perspectiveDepthToViewZ, orthographicDepthToViewZ,
    viewZToPerspectiveDepth, logarithmicDepthToViewZ, getScreenPosition, getViewPosition,
    float, bool, int, vec2, vec3, vec4, Fn, If, Loop, Continue, Break, min, max, mix,
    abs, sub, dot, cross, normalize, step, sqrt, select } from 'three/tsl';

// nearestIn: how near the nearest thing stands in every block of pixels (nearest_blocks.js): { count: how many blocks across and down,
//   around: [blocks on each side ...], of(block): the distances for these surroundings, metres }. With it a ray leaps over empty air; what it finds is the same.
// counted: a variable that counts the looks of a ray, for tests.
export function makeScreenSpaceTrace({ colorNode, depthNode, objectIdNode, sampleRadiance, hitNormalNode,
    camera, projection, projectionInverse, near, far, maxDistance, thickness, quality,
    coarseDepthGate = float(1), nearestIn = null, counted = null,
    logarithmicDepthBuffer = false }) {
    // textureSize is uvec2. Ray/viewport arithmetic must stay floating point;
    // integer division would reduce every clipped ray's extent to zero.
    const resolution = vec2(textureSize(depthNode));
    const getViewZ = depth => camera.isPerspectiveCamera
        ? perspectiveDepthToViewZ(depth, near, far) : orthographicDepthToViewZ(depth, near, far);
		const sampleDepth = ( uv ) => {

			const depth = depthNode.sample( uv ).r;

			if ( logarithmicDepthBuffer === true ) {

				const viewZ = logarithmicDepthToViewZ( depth, near, far );

				return viewZToPerspectiveDepth( viewZ, near, far );

			}

			return depth;

		};

		// A nearest-only depth field is a staircase at grazing angles. Use both
		// nearest and bilinear depth, as in Tomasz Stachowiak's depth-ray marcher:
		// https://gist.github.com/h3r2tic/9c8356bdaefbe80b1a22ae0aaee192db
		// Their farther value finds a continuous crossing; the nearer value
		// rejects interpolation across unrelated foreground/background surfaces.
		const rangeWithNearest = Fn( ( [ coord, nearest ] ) => {
			const pixel = coord.mul( resolution ).sub( 0.5 ).toVar();
			const base = pixel.floor().toVar();
			const f = pixel.fract().toVar();
			const at = offset => sampleDepth( base.add( offset ).add( 0.5 ).div( resolution ) );
			const d00 = at( vec2( 0, 0 ) ).toVar();
			const d10 = at( vec2( 1, 0 ) ).toVar();
			const d01 = at( vec2( 0, 1 ) ).toVar();
			const d11 = at( vec2( 1, 1 ) ).toVar();
			const linear = getViewZ( mix( mix( d00, d10, f.x ), mix( d01, d11, f.x ), f.y ) ).negate();
			return vec2( min( nearest, linear ), max( nearest, linear ) );
		} );
		const depthRange = (coord, nearest = getViewZ(sampleDepth(coord)).negate()) => rangeWithNearest(coord, nearest);

    return Fn(([origin, direction, geometricNormal, receiverKey, rayRoughness]) => {
        const viewPosition = origin.toVar();
        const viewIncidentDir = normalize(viewPosition).toVar();
        // A rough metal throws a whole cone back, and its small bumps are lost in that. One ray that follows every bump hits the thing beside it here and
        // the sky there, and draws a torn edge into it: the rougher, the more the ray goes where the even surface sends it.
        const evenDir = viewIncidentDir.reflect(normalize(geometricNormal));
        const viewReflectDir = normalize(mix(normalize(direction), evenDir, rayRoughness.smoothstep(0.12, 0.42).mul(0.85))).toVar();
        const viewNormal = normalize(viewIncidentDir.negate().add(viewReflectDir));
        const receiverPlane = normalize(geometricNormal).toVar();
        const receiverId = receiverKey;
        const minHitSeparation = max(thickness.mul(0.01), 0.001);
        const outputValue = vec4(0).toVar();
        const originUv = getScreenPosition(viewPosition,projection).toVar();
        const inHistory = originUv.x.greaterThan(0).and(originUv.x.lessThan(1))
            .and(originUv.y.greaterThan(0)).and(originUv.y.lessThan(1))
            .and(viewPosition.z.lessThan(near.negate()));
        If(inHistory.and(dot(viewReflectDir,receiverPlane).greaterThan(0.001)).and(rayRoughness.lessThan(0.8)),()=>{
			// adapt maximum distance to the local geometry (see https://www.mathsisfun.com/algebra/vectors-dot-product.html)
			const maxReflectRayLen = maxDistance.div( max( dot( viewIncidentDir.negate(), viewNormal ), 0.05 ) ).toVar();

			// compute the maximum point of the reflection ray in view space
			const d1viewPosition = viewPosition.add( viewReflectDir.mul( maxReflectRayLen ) ).toVar();

			// check if d1viewPosition lies behind the camera near plane
			If( bool(camera.isPerspectiveCamera).and( d1viewPosition.z.greaterThan( near.negate() ) ), () => {

				// if so, ensure d1viewPosition is clamped on the near plane.
				// this prevents artifacts during the ray marching process
				const t = sub( near.negate(), viewPosition.z ).div( viewReflectDir.z );
				d1viewPosition.assign( viewPosition.add( viewReflectDir.mul( t ) ) );

			} );

			// d0 and d1 are the start and maximum points of the reflection ray in screen space
			const d0 = originUv.mul( resolution ).toVar();
			const d1 = getScreenPosition( d1viewPosition, projection ).mul( resolution ).toVar();

			const delta = d1.sub( d0 ).toVar();
			const rayPixels = max( abs( delta.x ), abs( delta.y ) ).toVar();
			// Subpixel rays naturally retain zero coverage below.
			// Clip the march to the viewport before distributing samples. A ray
			// clipped at the camera near plane can otherwise be millions of pixels.
			const endS = float( 1 ).toVar();
			for ( const axis of [ 'x', 'y' ] ) {
				If( delta[ axis ].greaterThan( 0.00001 ), () => {
					endS.assign( min( endS, resolution[ axis ].sub( d0[ axis ] ).sub( 1 ).div( delta[ axis ] ) ) );
				} ).ElseIf( delta[ axis ].lessThan( - 0.00001 ), () => {
					endS.assign( min( endS, d0[ axis ].sub( 1 ).negate().div( delta[ axis ] ) ) );
				} );
			}
			endS.assign( endS.max( 0 ) );
			const totalStep = int( rayPixels.mul( endS ).mul( quality.clamp() ).ceil().clamp( 1, 128 ) ).toConst();
			const invZ0 = viewPosition.z.reciprocal().toConst();
			const invZ1 = d1viewPosition.z.reciprocal().toConst();
			const rayZAt = camera.isPerspectiveCamera
				? s => mix( invZ0, invZ1, s ).reciprocal().negate()
				: s => mix( viewPosition.z, d1viewPosition.z, s ).negate();
			const uvAt = s => d0.add( delta.mul( s ) ).div( resolution );
			const bias = max( viewPosition.z.abs().mul( 0.000002 ), 0.0002 ).toVar();
			const previousS = float( 0 ).toVar();
			const lo = float( 0 ).toVar();
			const hi = float( 0 ).toVar();
			const found = bool( false ).toVar();
			const output = vec4( 0 ).toVar();
			const isSelf = Fn(([coord])=>{
				const self=bool(false).toVar();
				If(receiverId.greaterThan(1.5),()=>{
					self.assign(abs(objectIdNode.sample(coord).sub(receiverId)).lessThan(.25));
				});
				return self;
			});

			// Quadratic spacing preserves nearby detail with a fixed cost.
			const sAt = look => { const fraction = float( look ).div( totalStep ); return fraction.mul( fraction ).mul( endS ); };
			const i = int( 1 ).toVar();
			const known = float( - 1 ).toVar(); // up to there something in this block may stand in the way: every look counts
			const blockPixels = nearestIn ? resolution.div( nearestIn.count ).toVar() : null;
			const onward = step( vec2( 0 ), delta ).toVar(); // 1 where it goes to the right, or down

			Loop( i.lessThanEqual( totalStep ), () => {
				counted?.addAssign( 1 );
				const s = sAt( i ).toVar();
				const coord = uvAt( s ).toVar();
				const rayDepth = rayZAt(s).toVar();
				if ( nearestIn ) If( s.greaterThan( known ), () => {
					const block = coord.mul( nearestIn.count ).floor().toVar(), distances = nearestIn.of( block ).toVar(), leap = float( - 1 ).toVar();
					nearestIn.around.forEach( ( reach, k ) => If( leap.lessThan( 0 ), () => {
						// where it leaves these surroundings, and how far it has come from the eye by then: nowhere in between is it farther away
						const edge = block.add( onward.mul( 2 * reach + 1 ) ).sub( reach ).mul( blockPixels ).sub( d0 );
						const leaves = axis => select( abs( delta[ axis ] ).greaterThan( 0.0001 ), edge[ axis ].div( delta[ axis ] ), 1e9 );
						const out = min( leaves( 'x' ), leaves( 'y' ) ).clamp( s, endS ).toVar();
						If( max( rayDepth, rayZAt( out ) ).lessThan( distances[ 'xyz'[ k ] ] ), () => { leap.assign( out ); } ).Else( () => { known.assign( out ); } );
					} ) );
					If( leap.greaterThanEqual( 0 ), () => {
						// the last look in there goes by as if it had been taken
						const last = int( sqrt( leap.div( endS.max( 1e-9 ) ) ).mul( float( totalStep ) ).floor() ).clamp( i, totalStep ).toVar();
						previousS.assign( sAt( last ) ); i.assign( last.add( 1 ) ); known.assign( leap );
						Continue();
					} );
				} );
				If( isSelf( coord ), () => { previousS.assign( s ); i.addAssign( 1 ); Continue(); } );
				const nearest = getViewZ(sampleDepth(coord)).negate().toVar();
				// A crossing requires ray >= max(nearest, bilinear) + bias.
				// ray < nearest + bias therefore cannot cross. Avoid the four
				// interpolation reads on these empty steps without changing the
				// accepted crossings, refinement, or first-occluder behavior.
				If(coarseDepthGate.lessThan(.5).or(rayDepth.greaterThanEqual(nearest.add(bias))), () => {
					const range = depthRange(coord, nearest).toVar();
					If(rayDepth.greaterThanEqual(range.y.add(bias)), () => {
						lo.assign(previousS); hi.assign(s); found.assign(true); Break();
					});
				} );
				previousS.assign( s ); i.addAssign( 1 );
			} );

			If( found, () => {
				// Refine the crossing, not merely the first sample inside a thick
				// depth slab. This removes the alternating hit/miss contour bands.
				Loop( 6, () => {
					const s = lo.add( hi ).mul( 0.5 ).toVar();
					const coord = uvAt( s ).toVar();
					If( isSelf( coord ).not().and( rayZAt( s ).greaterThanEqual( depthRange( coord ).y.add( bias ) ) ), () => {
						hi.assign( s );
					} ).Else( () => { lo.assign( s ); } );
				} );
				const coord = uvAt( hi ).toVar();
				const range = depthRange( coord ).toVar();
				const penetration = rayZAt( hi ).sub( range.x );
				const hitDepth = sampleDepth( coord ).toVar();
				const hitPosition = getViewPosition( coord, hitDepth, projectionInverse ).toVar();
				const separation = hitPosition.sub( viewPosition ).toVar();
				// Stop at the first surface even if its crossing cannot be resolved.
				// Marching through rejected occluders leaks unrelated objects into SSR.
				If( penetration.lessThanEqual( thickness )
					.and( objectIdNode.sample( coord ).greaterThan( 0.5 ) )
					.and( hitDepth.lessThan( 0.999999 ) )
					.and( dot( separation, receiverPlane ).greaterThan( minHitSeparation ) ), () => {
					// Test geometric orientation, not the hit's normal map. Bump
					// normals describe shading and cannot punch holes in an occluder.
					let normal;
					if(hitNormalNode){normal=normalize(hitNormalNode.sample(coord)).toVar();}
					else{
					const dx = vec2( 1, 0 ).div( resolution );
					const dy = vec2( 0, 1 ).div( resolution );
					const at = uv => getViewPosition( uv, sampleDepth( uv ), projectionInverse );
					const right = at( coord.add( dx ) ).sub( hitPosition ).toVar();
					const left = hitPosition.sub( at( coord.sub( dx ) ) ).toVar();
					const down = at( coord.add( dy ) ).sub( hitPosition ).toVar();
					const up = hitPosition.sub( at( coord.sub( dy ) ) ).toVar();
					const tangentX = left.toVar();
					const tangentY = up.toVar();
					If( abs( right.z ).lessThan( abs( left.z ) ), () => { tangentX.assign( right ); } );
					If( abs( down.z ).lessThan( abs( up.z ) ), () => { tangentY.assign( down ); } );
					normal = normalize( cross( tangentX, tangentY ) ).toVar();
					}
					If( dot( normal, hitPosition ).greaterThan( 0 ), () => { normal.mulAssign( - 1 ); } );
					const facing = dot( normal, viewReflectDir ).negate().toVar();
					If( facing.greaterThan( 0 ), () => {
						// Filter incoming light over the projected specular cone, not
						// neighbouring receivers with unrelated normals/materials.
						const focalPixels = resolution.y.mul( projection[ 1 ][ 1 ] ).mul( 0.5 );
						const footprint = rayRoughness.mul( rayRoughness ).mul( 2 )
							.mul( separation.length() ).mul( focalPixels ).div( hitPosition.z.abs().max( 0.01 ) ).max( 1 );
						const lod = footprint.log2().max( 0 );
						const color = sampleRadiance ? sampleRadiance(coord,lod) : colorNode.sample( coord ).level( lod );
						const border = min( min( coord.x, coord.y ), min( coord.x.oneMinus(), coord.y.oneMinus() ) );
						const fadeWidth = footprint.div( min( resolution.x, resolution.y ) ).mul( 2 ).clamp( 0.04, 0.15 );
						// A ray that comes out deep behind its hit, or that only grazes it, hardly knows what it has met: it lets go of it by degrees.
						// (All or nothing drew a torn edge into the metal of a wall, between the dark rib beside it and the bright sky.)
						// How much of the cone does it meet? Beside its outline a part goes by: eight looks around the hit tell how much, and half of them is none.
						// (One ray alone is all or nothing, and the bumps of a rough metal throw it to and fro over that outline.)
						const met = float( 1 ).toVar();
						If( footprint.greaterThan( 3 ), () => {
							const reach = footprint.mul( 0.5 ).min( resolution.y.mul( 0.05 ) ).toVar(), here = hitPosition.z.negate().toVar();
							// (a thing seen aslant lies deeper there by itself)
							const slack = reach.mul( here ).div( focalPixels ).mul( 3 ).add( 0.03 ).toVar(), around = float( 0 ).toVar(), way = vec2( 1, 0 ).toVar();
							Loop( 8, () => {
								const there = getViewZ( sampleDepth( coord.add( way.mul( reach ).div( resolution ) ) ) ).negate();
								around.addAssign( there.sub( here ).smoothstep( slack, slack.mul( 2 ) ).oneMinus() );
								way.assign( vec2( way.x.sub( way.y ), way.x.add( way.y ) ).mul( Math.SQRT1_2 ) );
							} );
							met.assign( around.div( 8 ).smoothstep( 0.5, 0.95 ) );
						} );
						const confidence = border.smoothstep( 0.003, fadeWidth ).mul( met )
							.mul( rayRoughness.smoothstep( 0.55, 0.8 ).oneMinus() )
							.mul( penetration.div( thickness ).smoothstep( 0.45, 1 ).oneMinus() )
							.mul( facing.smoothstep( 0, 0.14 ) );
						output.assign( vec4( color.rgb.mul( confidence ), color.a.mul( confidence ) ) );
					} );
				} );
			} );

            outputValue.assign(output);
        });
        return outputValue;
    });
}
