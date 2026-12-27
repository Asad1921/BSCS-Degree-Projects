/**
 * Lightweight zero-dependency test assertion helper (works in Browser & Node 20+).
 */
export function assert(condition, message) {
    if (!condition) {
        throw new Error(`Assertion failed: ${message}`);
    }
}

export function assertEqual(actual, expected, message) {
    if (actual !== expected) {
        throw new Error(`${message}\n  Expected: ${String(expected)}\n  Actual:   ${String(actual)}`);
    }
}

export async function assertRejects(fn, message) {
    let threw = false;
    try {
        await fn();
    } catch {
        threw = true;
    }
    if (!threw) {
        throw new Error(`Expected function to throw/reject: ${message}`);
    }
}

export function createSuite(name) {
    const tests = [];
    return {
        name,
        test(label, fn) {
            tests.push({ label, fn });
        },
        async run() {
            const results = [];
            for (const t of tests) {
                try {
                    await t.fn();
                    results.push({ label: t.label, passed: true });
                } catch (err) {
                    results.push({ label: t.label, passed: false, error: err.message });
                }
            }
            return { name, results };
        }
    };
}
