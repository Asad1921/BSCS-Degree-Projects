/**
 * MerkleGuard Benchmark Laboratory
 *
 * Measures live execution times using performance.now() across multiple
 * block counts (100, 500, 1000, 5000, 10000) and trials for:
 *   1. Merkle tree construction
 *   2. Proof generation
 *   3. Proof verification
 *   4. Single-block update
 *   5. Tamper detection (1 modified block)
 *
 * No timings are hardcoded. Results depend on hardware, browser JS engine,
 * Web Crypto scheduling overhead, and OS background load.
 */

import { buildMerkleTree, updateBlockInTree } from './merkle-tree.js';
import { generateMerkleProof } from './proof-generator.js';
import { verifyMerkleProof } from './proof-verifier.js';
import { compareTrees } from './integrity-checker.js';

export const DEFAULT_BENCHMARK_SIZES = [100, 500, 1000, 5000, 10000];

/**
 * Generates deterministic synthetic blocks of `blockSize` bytes without using
 * slow cryptographic RNG so dataset generation does not distort timing.
 *
 * @param {number} blockCount
 * @param {number} blockSize
 * @returns {Uint8Array[]}
 */
function createSyntheticBlocks(blockCount, blockSize) {
    const blocks = new Array(blockCount);
    for (let i = 0; i < blockCount; i++) {
        const buf = new Uint8Array(blockSize);
        buf[0] = i & 0xff;
        buf[1] = (i >> 8) & 0xff;
        buf[2] = (i >> 16) & 0xff;
        buf[3] = 0x4d; // 'M'
        if (blockSize > 4) {
            buf.fill((i * 31 + 7) & 0xff, 4);
        }
        blocks[i] = buf;
    }
    return blocks;
}

function summarizeSamples(samples) {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const v of samples) {
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
    }
    return {
        min,
        avg: sum / samples.length,
        max,
        samples
    };
}

/**
 * Yields to the browser event loop so UI updates and progress indicators stay responsive.
 */
function yieldFrame() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Runs empirical benchmarks for the requested block counts and trial count.
 *
 * @param {{
 *   blockCounts?: number[],
 *   blockSize?: number,
 *   trials?: number,
 *   shouldAbort?: () => boolean,
 *   onProgress?: (info: { currentSize: number, trial: number, totalSteps: number, completedSteps: number, message: string }) => void
 * }} [options]
 */
export async function runBenchmarkSuite(options = {}) {
    const blockCounts =
        Array.isArray(options.blockCounts) && options.blockCounts.length > 0
            ? options.blockCounts
            : DEFAULT_BENCHMARK_SIZES;
    const blockSize = options.blockSize || 256;
    const trials = Math.max(1, Math.min(10, options.trials || 3));
    const shouldAbort = typeof options.shouldAbort === 'function' ? options.shouldAbort : () => false;
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};

    const totalSteps = blockCounts.length * trials;
    let completedSteps = 0;
    const rows = [];

    for (const n of blockCounts) {
        if (shouldAbort()) break;

        const blocks = createSyntheticBlocks(n, blockSize);
        const buildTimes = [];
        const proofGenTimes = [];
        const proofVerifyTimes = [];
        const updateTimes = [];
        const tamperTimes = [];

        let lastTree = null;

        for (let t = 1; t <= trials; t++) {
            if (shouldAbort()) break;

            onProgress({
                currentSize: n,
                trial: t,
                totalSteps,
                completedSteps,
                message: `Benchmarking ${n.toLocaleString()} blocks (trial ${t}/${trials})...`
            });
            await yieldFrame();

            // 1. Tree Construction
            const tBuildStart = performance.now();
            const tree = await buildMerkleTree(blocks);
            const tBuildEnd = performance.now();
            buildTimes.push(tBuildEnd - tBuildStart);
            lastTree = tree;

            // Pick a middle-ish target block for proof & update
            const targetIdx = Math.floor(n / 2);

            // 2. Proof Generation (synchronous index traversal, repeat micro-batch if needed for sub-ms precision?
            // Keep single real call timing directly with performance.now())
            const tProofGenStart = performance.now();
            const proof = generateMerkleProof(tree, targetIdx);
            const tProofGenEnd = performance.now();
            proofGenTimes.push(tProofGenEnd - tProofGenStart);

            // 3. Proof Verification
            const tVerifyStart = performance.now();
            const verifyRes = await verifyMerkleProof(blocks[targetIdx], proof.proofSteps, tree.rootHex);
            const tVerifyEnd = performance.now();
            if (!verifyRes.valid) {
                throw new Error(`Benchmark sanity check failed during proof verification for n=${n}.`);
            }
            proofVerifyTimes.push(tVerifyEnd - tVerifyStart);

            // 4. Single-Block Update
            const modifiedBlock = blocks[targetIdx].slice();
            modifiedBlock[0] ^= 0xff;
            const tUpdateStart = performance.now();
            const updateRes = await updateBlockInTree(tree, blocks, targetIdx, modifiedBlock);
            const tUpdateEnd = performance.now();
            updateTimes.push(tUpdateEnd - tUpdateStart);

            // 5. Tamper Detection (compare original tree vs updated single-tamper tree)
            const tTamperStart = performance.now();
            const tamperRes = compareTrees(tree, updateRes.tree, blocks, updateRes.blocks);
            const tTamperEnd = performance.now();
            if (tamperRes.intact || tamperRes.modifiedBlocks.length !== 1) {
                throw new Error(`Benchmark sanity check failed during tamper detection for n=${n}.`);
            }
            tamperTimes.push(tTamperEnd - tTamperStart);

            completedSteps++;
        }

        if (lastTree && buildTimes.length > 0) {
            rows.push({
                blockCount: n,
                blockSize,
                trials: buildTimes.length,
                treeHeight: lastTree.height,
                totalNodes: lastTree.totalNodes,
                proofLength: Math.ceil(Math.log2(n)),
                build: summarizeSamples(buildTimes),
                proofGen: summarizeSamples(proofGenTimes),
                proofVerify: summarizeSamples(proofVerifyTimes),
                update: summarizeSamples(updateTimes),
                tamper: summarizeSamples(tamperTimes)
            });
        }
    }

    return {
        ranAt: new Date().toISOString(),
        blockSize,
        trials,
        aborted: shouldAbort(),
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'Node/CLI',
        rows
    };
}
