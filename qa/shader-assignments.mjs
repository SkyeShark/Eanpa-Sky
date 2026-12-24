// Finds values a generated shader may read before it has written them.
//
// The node system computes what several places share once, where it is needed
// first. If that place lies in one branch, the other branches read zero: nothing
// fails, and something is simply missing from the picture. This follows the
// branches of the WGSL text and lists every such read.

/** [{ name, line, text }] for the function bodies of a WGSL source */
export function readsBeforeWrites(wgsl) {
    const found = [], everything = Symbol('ends here');
    let blocks = null;
    const names = (text) => text.match(/\bnodeVar\d+\b/g) ?? [];
    const top = () => blocks[blocks.length - 1];
    const check = (text, line) => { for (const name of names(text)) if (!top().set.has(name) && !top().set.has(everything)) found.push({ name, line, text: text.trim().slice(0, 160) }); };
    const both = (a, b) => a.has(everything) ? b : b.has(everything) ? a : new Set([...a].filter((n) => b.has(n)));
    wgsl.split('\n').forEach((raw, at) => {
        const line = raw.trim(), n = at + 1;
        if (/^fn /.test(line)) { blocks = [{ kind: 'fn', set: new Set() }]; if (!line.endsWith('{')) blocks[0].open = false; return; }
        if (!blocks) return;
        if (line === '{' && blocks[0].open === false) { blocks[0].open = true; return; }
        if (line.startsWith('if ') || line.startsWith('if(')) { check(line, n); blocks.push({ kind: 'if', set: new Set(top().set) }); return; }
        if (line.startsWith('} else')) {
            const first = blocks.pop();
            const rest = line.slice(6);
            if (names(rest).length) check(rest, n);
            blocks.push({ kind: 'else', set: new Set(top().set), before: first.kind === 'else' ? both(first.before, first.set) : first.set });
            return;
        }
        if (/^(for|while|loop)\b/.test(line)) { check(line, n); blocks.push({ kind: 'loop', set: new Set(top().set) }); return; }
        if (line === '}') {
            const done = blocks.pop();
            if (!blocks.length) { blocks = null; return; }
            if (done.kind === 'else') top().set = both(done.before, done.set);
            return;
        }
        if (/^(break|continue|return\b.*);?$/.test(line)) { check(line, n); top().set = new Set([everything]); return; }
        const write = line.match(/^(nodeVar\d+)(\.\w+|\[[^\]]*\])?\s*=\s*(.*)$/);
        if (write) { check(write[3], n); if (!top().set.has(everything)) top().set.add(write[1]); return; }
        if (/^var\b/.test(line)) return;
        check(line, n);
    });
    return found;
}
