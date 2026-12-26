// The desert's saguaros and Joshua trees come from SeedThree (https://github.com/SkyeShark/SeedThree), pinned to one commit.
//
//   node qa/update-seedthree.mjs <commit or tag>    takes the loader and the licence of that commit into vendor/seedthree
//   node qa/update-seedthree.mjs --plants <folder>  takes saguaro.glb and joshua_tree.glb that were exported there
//   node qa/update-seedthree.mjs --check            are the files here still the ones that were taken?
//
// What was taken, from where and with which checksums stands in vendor/seedthree/UPSTREAM.json. Nothing of it is changed here:
// what should be different is changed in SeedThree. How the two plant files are made is written there too (`plants.made`).
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)), home = 'vendor/seedthree/', listFile = resolve(root, home + 'UPSTREAM.json');
const REPOSITORY = 'SkyeShark/SeedThree', TAKEN = { 'impostor-loader.js': 'src/api/impostor-loader.js', LICENSE: 'LICENSE' }, PLANTS = ['saguaro.glb', 'joshua_tree.glb'];
// (Git may turn the line ends of a text; they do not count)
const sum = async (path) => { const file = await readFile(resolve(root, path)); return createHash('sha256').update(path.endsWith('.glb') ? file : file.toString('utf8').replaceAll('\r\n', '\n')).digest('hex'); };
const list = JSON.parse(await readFile(listFile, 'utf8').catch(() => '{}')), [what, value] = process.argv.slice(2);
const keep = () => writeFile(listFile, JSON.stringify(list, null, 2) + '\n');

if (what === '--check') {
    const wrong = [];
    for (const [path, { sha256 }] of Object.entries({ ...list.files, ...list.plants?.files })) if (await sum(path).catch(() => '') !== sha256) wrong.push(path);
    if (wrong.length) { console.error('Not as taken from SeedThree: ' + wrong.join(', ')); process.exit(1); }
    console.log(`vendor/seedthree is ${REPOSITORY} at ${list.commit}`);
} else if (what === '--plants' && value) {
    const files = {};
    for (const name of PLANTS) { await copyFile(resolve(value, name), resolve(root, 'assets/vegetation', name)); files['assets/vegetation/' + name] = { sha256: await sum('assets/vegetation/' + name) }; }
    list.plants = { ...list.plants, commit: list.commit, files };
    await keep();
    console.log('taken: ' + PLANTS.join(', '));
} else if (what && !what.startsWith('-')) {
    const said = await fetch(`https://api.github.com/repos/${REPOSITORY}/commits/${encodeURIComponent(what)}`, { headers: { Accept: 'application/vnd.github.sha' } });
    if (!said.ok) throw new Error(`No commit ${what} in ${REPOSITORY} (${said.status})`);
    const commit = (await said.text()).trim(), files = {};
    await mkdir(resolve(root, home), { recursive: true });
    for (const [name, path] of Object.entries(TAKEN)) {
        const r = await fetch(`https://raw.githubusercontent.com/${REPOSITORY}/${commit}/${path}`);
        if (!r.ok) throw new Error(`${path} is not in ${commit} (${r.status})`);
        await writeFile(resolve(root, home + name), Buffer.from(await r.arrayBuffer()));
        files[home + name] = { from: path, sha256: await sum(home + name) };
    }
    Object.assign(list, { repository: `https://github.com/${REPOSITORY}`, commit, licence: 'MIT', files });
    await keep();
    console.log(`taken from ${REPOSITORY} at ${commit}: ${Object.keys(TAKEN).join(', ')}`);
} else { console.log('node qa/update-seedthree.mjs <commit or tag> | --plants <folder> | --check'); process.exit(1); }
