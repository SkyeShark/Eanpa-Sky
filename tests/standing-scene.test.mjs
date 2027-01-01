// Who stands still in the sample scene (src/standing.js): everything but what moves, in sets that change together.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from '../vendor/three/three.webgpu.js';
import {standStill, standingScene} from '../src/standing.js';

const mesh = (name, userData = {}) => Object.assign(new T.Mesh(), {name, userData}), group = (name, ...inside) => { const g = new T.Group(); g.name = name; if (inside.length) g.add(...inside); return g; };

test('everything below a thing joins its set, except for what moves and all that hangs on it', () => {
    const gate = group('gate', mesh('leaf')), lamp = mesh('lamp'), wall = mesh('wall'), yard = group('yard', wall, gate); wall.add(lamp); wall.position.set(1, 2, 3);
    assert.equal(standStill(yard, 'yard', (object) => object.name === 'gate'), 2);
    assert.deepEqual([wall.standing, lamp.standing, gate.children[0].standing], ['yard', 'yard', undefined]);
    // where it stands is worked out now, and no longer in every frame; the gate goes on moving
    assert.deepEqual([wall.matrixAutoUpdate, gate.matrixAutoUpdate], [false, true]);
    yard.updateMatrixWorld(); assert.deepEqual(new T.Vector3().setFromMatrixPosition(wall.matrixWorld).toArray(), [1, 2, 3]);
    gate.position.x = 4; yard.updateMatrixWorld(); assert.equal(gate.children[0].matrixWorld.elements[12], 4);
});

test('the sample scene has a set for what never changes, for plants, for bushes and for the rocks', () => {
    const rocks = group('eanpa_instanced_desert_rock_chunks', mesh('rock')), terrain = mesh('land'); terrain.add(rocks, mesh('cliff'));
    const orb = group('authored_inanna_orb_pivot', mesh('orb')), door = mesh('Cube001', {authoredRetractingDoor:true}), temple = {group:group('temple', mesh('tier'), orb, door)}, dressing = {group:group('bushes', mesh('sage'))}, vegetation = {group:group('plants', mesh('saguaro'))};
    assert.deepEqual(standingScene({terrain, temple, dressing, vegetation}), {land:3, camp:1, bushes:1, plants:1});
    assert.deepEqual([terrain.standing, rocks.children[0].standing, terrain.children[1].standing], ['land', 'rocks', 'land']);
    assert.deepEqual([temple.group.children[0].standing, orb.children[0].standing, door.standing], ['camp', undefined, undefined], 'the orb turns and the gate sinks');
    assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /\nstandingScene\(\{ terrain, temple, dressing, vegetation \}\);/);
});

test('the page keeps the values of its haze in the group that all share', () => {
    const page = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    for (const name of ['color', 'density']) assert.match(page, new RegExp(`THREE\\.uniform\\(scene\\.fog\\.${name}\\)\\.setGroup\\(THREE\\.renderGroup\\)`), name);
});
