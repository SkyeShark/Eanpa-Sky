// The shaders as the renderer really builds them: does one read a value before it is written?
// (tests/real-shaders.test.mjs asks the same without a graphics card, but not with every
// light, shadow and attachment of a running page.)
(async () => {
    const answers = await look.shaderCheck();
    const checks = Object.entries(answers).map(([name, answer]) => ({ name, pass: answer === 'fine', ...(answer === 'fine' ? {} : { answer }) }));
    return { pass: checks.length > 6 && checks.every((c) => c.pass), checks };
})()
