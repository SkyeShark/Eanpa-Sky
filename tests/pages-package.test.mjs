import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// GitHub Pages takes a site of a gigabyte. The packaging script refuses one that is too large or misses a module; here that shows
// before a push instead of in the deployment after it.
const root = fileURLToPath(new URL('../', import.meta.url));
const check = (...more) => JSON.parse(execFileSync(process.execPath, ['qa/build-pages.mjs', '--check', ...more], {cwd:root, encoding:'utf8', windowsHide:true}));

test('the packaged demo fits on GitHub Pages, and the page alone is smaller still', () => {
    const all = check(), page = check('--demo-only');
    assert.ok(all.bytes < 990_000_000, `${(all.bytes / 1e6).toFixed(0)} MB`); assert.ok(page.files < all.files && page.bytes < all.bytes - 100_000_000);
});
