import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// The desert's plants and their loader are SeedThree's, pinned to one commit. Whoever wants them different changes SeedThree.
const root = fileURLToPath(new URL('../', import.meta.url)), list = JSON.parse(readFileSync(new URL('../vendor/seedthree/UPSTREAM.json', import.meta.url), 'utf8'));

test('loader and plants are the ones that were taken from SeedThree', () => {
    assert.match(list.commit, /^[0-9a-f]{40}$/); assert.equal(list.repository, 'https://github.com/SkyeShark/SeedThree');
    assert.match(execFileSync(process.execPath, ['qa/update-seedthree.mjs', '--check'], {cwd:root, encoding:'utf8', windowsHide:true}), new RegExp(list.commit));
    assert.match(readFileSync(new URL('../src/vegetation.js', import.meta.url), 'utf8'), /from '\.\.\/vendor\/seedthree\/impostor-loader\.js'/);
});
