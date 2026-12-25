// Observe failures immediately: consumers await this batch later in boot.
export function preloadTasks(tasks, concurrency = 4) {
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('Invalid preload concurrency');
    const result = new Array(tasks.length);
    let next = 0, failed = false;
    const worker = async () => {
        while (!failed && next < tasks.length) {
            const index = next++;
            try { result[index] = await tasks[index](); }
            catch (error) { failed = true; throw error; }
        }
    };
    const pending = Promise.all(Array.from({length: Math.min(concurrency, tasks.length)}, worker))
        .then(() => result);
    pending.catch(() => {});
    return pending;
}
