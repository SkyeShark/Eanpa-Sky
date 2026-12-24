// Wind is a velocity, not a phase. Integrating it avoids a discontinuous
// cloud displacement when a weather transition changes wind after hours of play.
export function createCloudMotion(){
    const offset={x:0,y:0,z:0},previous={x:0,y:0,z:0};let last=null;
    return {offset,
        update(time,wind){
            if(!Number.isFinite(time))return offset;
            if(last!==null&&time>=last){
                const dt=time-last;
                for(const axis of ['x','y','z'])offset[axis]+=(previous[axis]+(wind[axis]??0))*.5*dt;
            }
            last=time;for(const axis of ['x','y','z'])previous[axis]=wind[axis]??0;
            return offset;
        },
    };
}

const TILE = 0.00005;       // tiles of the weather map per metre, as in mapUV of cloud_volume.js

/**
 * The patterns of the clouds are read at `(place - wind so far) * scale`, and a change of
 * weather blends the scales. Taken literally, that multiplies all the wind since the page
 * was opened: after an hour the clouds raced across the sky at hundreds of metres a second
 * during every change. So each pattern adds up its drift in its own measure. What it is
 * ahead of the plain formula goes into the shaders as a shift, zero until a scale changes.
 * unit: size of the clouds against the Earth's (a ring has smaller ones).
 */
export function createPatternDrift(unit = 1) {
    const map = {x: 0, z: 0}, cell = {x: 0, z: 0}, lump = {x: 0, z: 0}, ice = {along: 0, across: 0}, from = {x: 0, z: 0};
    let rise = 0, last = null;
    const wrap = (v) => v - Math.floor(v), way = (wind) => { const x = wind.x + 0.001, z = wind.z + 0.001, l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
    return {
        /** once a frame, after the wind has moved the clouds to `place` */
        advance(time, place, wind, {wScale, cellScale, dScale}) {
            const dt = last === null || !(time > last) ? 0 : time - last, [a, b] = way(wind);
            last = time; rise += 1.4 * dScale * dt;
            for (const axis of ['x', 'z']) {
                const step = place[axis] - from[axis];
                from[axis] = place[axis];
                map[axis] += step * wScale; cell[axis] += step * wScale * cellScale; lump[axis] += step * dScale;
                ice.along += step * (axis === 'x' ? a : b); ice.across += step * (axis === 'x' ? -b : a);
            }
        },
        /** the shifts for the scales and the wind of now */
        shifts(place, wind, {wScale, cellScale, dScale}) {
            const [a, b] = way(wind);
            return {
                map: [(map.z - place.z * wScale) * TILE, (map.x - place.x * wScale) * TILE],
                cell: [0.37 + wrap((cell.z - map.z * cellScale) * TILE / unit), 0.11 + wrap((cell.x - map.x * cellScale) * TILE / unit)],
                lump: [(place.x * dScale - lump.x) / unit, -rise / unit, (place.z * dScale - lump.z) / unit],
                ice: [place.x * a + place.z * b - ice.along, place.z * a - place.x * b - ice.across],
            };
        },
    };
}
