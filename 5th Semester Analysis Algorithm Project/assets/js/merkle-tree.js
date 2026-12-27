/**
 * MerkleGuard Merkle Tree Engine
 *
 * Implements:
 *   1. BUILD-TREE(blocks[0..n-1]) with domain separation (0x00 leaf, 0x01 internal)
 *      and unchanged odd-node promotion (no node duplication).
 *   2. UPDATE-BLOCK(tree, blocks, index, newBlockBytes) in O(log n) hash operations.
 *
 * All levels are stored in memory as arrays so sibling indices can be resolved
 * in O(1) via index XOR 1.
 */

import { bytesToHex, hashLeaf, hashInternal } from './crypto.js';

/**
 * Builds a complete binary Merkle Tree over an array of byte blocks.
 *
 * Algorithm (BUILD-TREE):
 *   1. Compute leaf hashes: level[i] = H(0x00 || blocks[i]).
 *   2. Store leaf level as levels[0].
 *   3. While current level has > 1 node:
 *      - Pair adjacent nodes (i, i+1) -> H(0x01 || level[i] || level[i+1]).
 *      - If level length is odd, promote the final unpaired node unchanged.
 *      - Append new level to levels.
 *   4. Return all levels; the sole node in the top level is the Merkle Root.
 *
 * Time Complexity:
 *   - Leaf hashing: O(N) total byte processing where N = sum(|blocks[i]|).
 *   - Tree construction: Theta(n) hash operations on 65-byte inputs, since
 *     n + ceil(n/2) + ceil(n/4) + ... + 1 < 2n (Master Theorem Case 1: T(n) = 2T(n/2) + Theta(1)).
 * Space Complexity:
 *   - Theta(n) hash digests stored across ceil(log2(n)) + 1 levels.
 *
 * @param {Uint8Array[]} blocks
 * @param {{ batchSize?: number, onProgress?: (info: { phase: string, completed: number, total: number }) => void }} [options]
 * @returns {Promise<{
 *   isEmpty: boolean,
 *   blockCount: number,
 *   height: number,
 *   totalNodes: number,
 *   hashOpsCount: number,
 *   promotedCount: number,
 *   levels: Uint8Array[][],
 *   hexLevels: string[][],
 *   nodeMeta: Array<Array<{
 *     level: number,
 *     index: number,
 *     promoted: boolean,
 *     leftChildIndex: number | null,
 *     rightChildIndex: number | null,
 *     leafStart: number,
 *     leafEnd: number,
 *     hashHex: string
 *   }>>,
 *   root: Uint8Array | null,
 *   rootHex: string | null
 * }>}
 */
export async function buildMerkleTree(blocks, options = {}) {
    if (!Array.isArray(blocks)) {
        throw new TypeError('buildMerkleTree expects an array of Uint8Array blocks.');
    }

    const n = blocks.length;
    if (n === 0) {
        return {
            isEmpty: true,
            blockCount: 0,
            height: 0,
            totalNodes: 0,
            hashOpsCount: 0,
            promotedCount: 0,
            levels: [],
            hexLevels: [],
            nodeMeta: [],
            root: null,
            rootHex: null
        };
    }

    const batchSize = options.batchSize || 256;
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

    // Step 1: Leaf hashing H(0x00 || block[i])
    const leafLevel = new Array(n);
    const leafHex = new Array(n);
    const leafMeta = new Array(n);

    for (let start = 0; start < n; start += batchSize) {
        const end = Math.min(start + batchSize, n);
        const batchPromises = [];
        for (let i = start; i < end; i++) {
            batchPromises.push(hashLeaf(blocks[i]));
        }
        const hashes = await Promise.all(batchPromises);
        for (let offset = 0; offset < hashes.length; offset++) {
            const idx = start + offset;
            const digest = hashes[offset];
            const hex = bytesToHex(digest);
            leafLevel[idx] = digest;
            leafHex[idx] = hex;
            leafMeta[idx] = {
                level: 0,
                index: idx,
                promoted: false,
                leftChildIndex: null,
                rightChildIndex: null,
                leafStart: idx,
                leafEnd: idx,
                hashHex: hex
            };
        }
        if (onProgress) {
            onProgress({ phase: 'leaf-hashing', completed: end, total: n });
        }
    }

    const levels = [leafLevel];
    const hexLevels = [leafHex];
    const nodeMeta = [leafMeta];

    let totalNodes = n;
    let hashOpsCount = n;
    let promotedCount = 0;

    // Step 2: Bottom-up internal level construction
    let currentLevel = leafLevel;
    let currentMeta = leafMeta;
    let levelIndex = 1;

    while (currentLevel.length > 1) {
        const len = currentLevel.length;
        const nextCount = Math.ceil(len / 2);
        const nextLevel = new Array(nextCount);
        const nextHex = new Array(nextCount);
        const nextMeta = new Array(nextCount);

        const pairJobs = [];
        const pairPositions = [];

        for (let i = 0; i < len; i += 2) {
            const outIdx = i >> 1;
            if (i + 1 < len) {
                pairPositions.push({ outIdx, leftIdx: i, rightIdx: i + 1 });
                pairJobs.push(hashInternal(currentLevel[i], currentLevel[i + 1]));
                hashOpsCount++;
            } else {
                // Odd number of nodes: promote final unpaired node UNCHANGED (no duplication)
                const promotedBytes = new Uint8Array(currentLevel[i]);
                const promotedHex = bytesToHex(promotedBytes);
                nextLevel[outIdx] = promotedBytes;
                nextHex[outIdx] = promotedHex;
                nextMeta[outIdx] = {
                    level: levelIndex,
                    index: outIdx,
                    promoted: true,
                    leftChildIndex: i,
                    rightChildIndex: null,
                    leafStart: currentMeta[i].leafStart,
                    leafEnd: currentMeta[i].leafEnd,
                    hashHex: promotedHex
                };
                promotedCount++;
            }
        }

        // Resolve internal node hashes in batches to avoid overwhelming microtask queue on large trees
        for (let start = 0; start < pairJobs.length; start += batchSize) {
            const end = Math.min(start + batchSize, pairJobs.length);
            const resolved = await Promise.all(pairJobs.slice(start, end));
            for (let k = 0; k < resolved.length; k++) {
                const { outIdx, leftIdx, rightIdx } = pairPositions[start + k];
                const digest = resolved[k];
                const hex = bytesToHex(digest);
                nextLevel[outIdx] = digest;
                nextHex[outIdx] = hex;
                nextMeta[outIdx] = {
                    level: levelIndex,
                    index: outIdx,
                    promoted: false,
                    leftChildIndex: leftIdx,
                    rightChildIndex: rightIdx,
                    leafStart: currentMeta[leftIdx].leafStart,
                    leafEnd: currentMeta[rightIdx].leafEnd,
                    hashHex: hex
                };
            }
        }

        levels.push(nextLevel);
        hexLevels.push(nextHex);
        nodeMeta.push(nextMeta);
        totalNodes += nextCount;

        if (onProgress) {
            onProgress({ phase: 'internal-hashing', completed: levelIndex, total: Math.ceil(Math.log2(n)) || 1 });
        }

        currentLevel = nextLevel;
        currentMeta = nextMeta;
        levelIndex++;
    }

    const topLevel = levels[levels.length - 1];
    const root = topLevel[0];
    const rootHex = hexLevels[hexLevels.length - 1][0];

    return {
        isEmpty: false,
        blockCount: n,
        height: levels.length - 1,
        totalNodes,
        hashOpsCount,
        promotedCount,
        levels,
        hexLevels,
        nodeMeta,
        root,
        rootHex
    };
}

/**
 * Efficiently updates a single data block in an existing Merkle Tree without
 * rebuilding unaffected subtrees.
 *
 * Precondition:
 *   The total number of blocks n remains unchanged (same tree topology).
 *
 * Algorithm:
 *   1. Recompute leaf hash for blocks[blockIndex]: H(0x00 || newBlockBytes).
 *   2. Replace levels[0][blockIndex].
 *   3. Walk upward from leaf to root, recomputing ONLY ancestor nodes along
 *      the path using sibling = idx XOR 1.
 *   4. Promoted nodes along the path propagate the updated child hash unchanged.
 *
 * Time Complexity:  O(log n) hash operations (at most ceil(log2(n)) + 1 hashes).
 * Space Complexity: O(1) extra hash state beyond the updated node copies.
 *
 * @param {Awaited<ReturnType<typeof buildMerkleTree>>} tree
 * @param {Uint8Array[]} blocks
 * @param {number} blockIndex
 * @param {Uint8Array} newBlockBytes
 * @returns {Promise<{
 *   tree: Awaited<ReturnType<typeof buildMerkleTree>>,
 *   blocks: Uint8Array[],
 *   blockIndex: number,
 *   previousBlockHash: string,
 *   updatedBlockHash: string,
 *   previousRoot: string,
 *   updatedRoot: string,
 *   hashesRecomputed: number,
 *   totalTreeNodes: number,
 *   preservedNodesCount: number,
 *   updatedPath: Array<{
 *     level: number,
 *     nodeIndex: number,
 *     siblingIndex: number | null,
 *     promoted: boolean,
 *     oldHashHex: string,
 *     newHashHex: string
 *   }>
 * }>}
 */
export async function updateBlockInTree(tree, blocks, blockIndex, newBlockBytes) {
    if (!tree || tree.isEmpty) {
        throw new Error('Cannot update a block in an empty Merkle Tree.');
    }
    if (!Number.isInteger(blockIndex) || blockIndex < 0 || blockIndex >= tree.blockCount) {
        throw new RangeError(
            `Block index ${blockIndex} out of bounds (valid range: 0..${tree.blockCount - 1}).`
        );
    }
    if (!(newBlockBytes instanceof Uint8Array)) {
        throw new TypeError('newBlockBytes must be a Uint8Array.');
    }

    const previousBlockHash = tree.hexLevels[0][blockIndex];
    const previousRoot = tree.rootHex;

    // Clone tree structures cleanly so reference trees remain immutable
    const levels = tree.levels.map((lvl) => lvl.slice());
    const hexLevels = tree.hexLevels.map((lvl) => lvl.slice());
    const nodeMeta = tree.nodeMeta.map((lvl) => lvl.map((meta) => ({ ...meta })));
    const updatedBlocks = blocks.slice();
    updatedBlocks[blockIndex] = newBlockBytes.slice();

    // 1. Recompute leaf hash
    const newLeafDigest = await hashLeaf(updatedBlocks[blockIndex]);
    const newLeafHex = bytesToHex(newLeafDigest);
    levels[0][blockIndex] = newLeafDigest;
    hexLevels[0][blockIndex] = newLeafHex;
    nodeMeta[0][blockIndex].hashHex = newLeafHex;

    let hashesRecomputed = 1;
    const updatedPath = [
        {
            level: 0,
            nodeIndex: blockIndex,
            siblingIndex: (blockIndex ^ 1) < levels[0].length ? (blockIndex ^ 1) : null,
            promoted: false,
            oldHashHex: previousBlockHash,
            newHashHex: newLeafHex
        }
    ];

    // 2. Recompute only the O(log n) ancestor path
    let idx = blockIndex;
    for (let lvl = 0; lvl < levels.length - 1; lvl++) {
        const siblingIdx = idx ^ 1;
        const parentIdx = idx >> 1;
        const oldParentHex = hexLevels[lvl + 1][parentIdx];

        let parentDigest;
        let promoted = false;
        let recordedSibling = null;

        if (siblingIdx < levels[lvl].length) {
            recordedSibling = siblingIdx;
            if (idx % 2 === 0) {
                parentDigest = await hashInternal(levels[lvl][idx], levels[lvl][siblingIdx]);
            } else {
                parentDigest = await hashInternal(levels[lvl][siblingIdx], levels[lvl][idx]);
            }
            hashesRecomputed++;
        } else {
            // Node had no sibling on this level; promoted unchanged
            parentDigest = new Uint8Array(levels[lvl][idx]);
            promoted = true;
        }

        const parentHex = bytesToHex(parentDigest);
        levels[lvl + 1][parentIdx] = parentDigest;
        hexLevels[lvl + 1][parentIdx] = parentHex;
        nodeMeta[lvl + 1][parentIdx].hashHex = parentHex;

        updatedPath.push({
            level: lvl + 1,
            nodeIndex: parentIdx,
            siblingIndex: recordedSibling,
            promoted,
            oldHashHex: oldParentHex,
            newHashHex: parentHex
        });

        idx = parentIdx;
    }

    const updatedRootBytes = levels[levels.length - 1][0];
    const updatedRoot = hexLevels[hexLevels.length - 1][0];

    const updatedTree = {
        ...tree,
        levels,
        hexLevels,
        nodeMeta,
        root: updatedRootBytes,
        rootHex: updatedRoot
    };

    const touchedNodes = updatedPath.length;
    const preservedNodesCount = Math.max(0, tree.totalNodes - touchedNodes);

    return {
        tree: updatedTree,
        blocks: updatedBlocks,
        blockIndex,
        previousBlockHash,
        updatedBlockHash: newLeafHex,
        previousRoot,
        updatedRoot,
        hashesRecomputed,
        totalTreeNodes: tree.totalNodes,
        preservedNodesCount,
        updatedPath
    };
}
