# Checks of the running sky

Two kinds of test guard the sky and the weather.

`npm test` needs no graphics card. It covers the arithmetic, the order of events, and the
text of the shaders as they are really generated (`tests/real-shaders.test.mjs`).

Whether a compiler takes those shaders can be asked without a graphics card, too. The first command writes out all that
the page builds, through every weather, the second lets the compiler of Firefox read them (with [Deno](https://deno.com)):

```sh
node qa/write-shaders.mjs .artifacts/shaders earth      # or ringworld, shieldworld; then balanced, high or performance
deno run --unstable-webgpu --no-config --allow-read qa/read-shaders.js .artifacts/shaders
```

What only a graphics card can answer is asked by the contracts, `qa/*-contract.js`: do the
shadows belong to the clouds, does a picture hold a ghost of the one before, can the rain
be seen. One command runs them all in a hidden browser of its own and prints a line for each:

```sh
node qa/run-contracts.mjs              # all, in under six minutes
node qa/run-contracts.mjs rain shield  # those whose name contains a word
node qa/run-contracts.mjs --list       # what each of them proves
node qa/run-contracts.mjs --demo       # with the two that need the whole demo world
```

The numbers behind each line are kept in `.artifacts/contracts/<name>.json`, and what the
pages complained about in `messages.txt` beside them. The command ends with an error if one
check failed or had no time to run. `BROWSER_PATH` names another browser.

`--soft --size 320x180` draws on the processor: slow, but enough to try one contract on a
machine without a graphics card. The page then leaves out shadows and the light bake.

## Write one

A contract is a single expression that the page evaluates. It returns
`{ pass, checks: [{ name, pass, ... }] }`; whatever else a check carries is printed when it
fails, so put the measured numbers there.

- On the look page (`weather-look.html`) begin with `look.apply({ weather, tod, yaw, pitch })`.
  It is the country a visitor would see. `contract-tools.mjs` turns pictures into numbers.
- On the fixture (`sky-fixture.html`), which has the whole reflection pipeline over plain
  shapes, the runner has already called `__skyFixture.reset(state)`. The clock stands still:
  draw frames with `__skyFixture.frame(time)`.

Then add a line to the list in `run-contracts.mjs`. A contract of the look page also joins the
list in `tests/contracts-run.test.mjs`, which runs it against a renderer that draws nothing: a
wrong name shows there in seconds. Leave the page as you found it: the next contract runs in
the same one. Shared numbers go to the card once per display refresh, so
wait for `requestAnimationFrame` between a change and the picture that should show it.

Ask for what a visitor would notice, and pick limits between what is right and what is
broken, not just above today's number.
