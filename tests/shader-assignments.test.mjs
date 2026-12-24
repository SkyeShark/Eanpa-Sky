import test from 'node:test';
import assert from 'node:assert/strict';
import {readsBeforeWrites} from '../qa/shader-assignments.mjs';

const names = wgsl => [...new Set(readsBeforeWrites(wgsl).map(f => f.name))];
const body = lines => ['fn main( a : f32 ) -> f32 {', 'var nodeVar0 : f32;', ...lines, '}'].join('\n');

test('a value computed in one branch and read in another is found', () => {
    assert.deepEqual(names(body(['if ( ( a > 1.0 ) ) {', 'nodeVar0 = 2.0;', 'nodeVar1 = nodeVar0;', '} else {', 'nodeVar1 = nodeVar0;', '}', 'return nodeVar1;'])), ['nodeVar0']);
    assert.deepEqual(names(body(['if ( ( a > 1.0 ) ) {', 'nodeVar0 = 2.0;', '}', 'return nodeVar0;'])), ['nodeVar0']);
    assert.deepEqual(names(body(['for ( var i : i32 = 0; i < 4; i ++ ) {', 'nodeVar0 = 2.0;', '}', 'return nodeVar0;'])), ['nodeVar0']);
});
test('a value written on every way to its reader is fine', () => {
    assert.deepEqual(names(body(['nodeVar0 = 1.0;', 'if ( ( nodeVar0 > a ) ) {', 'nodeVar1 = nodeVar0;', '} else {', 'nodeVar1 = 3.0;', '}', 'return nodeVar1;'])), []);
    assert.deepEqual(names(body(['nodeVar0 = 0.0;', 'for ( var i : i32 = 0; i < 4; i ++ ) {', 'if ( ( nodeVar0 > 3.0 ) ) {', 'break;', '}', 'nodeVar0 = ( nodeVar0 + 1.0 );', '}', 'return nodeVar0;'])), []);
});
