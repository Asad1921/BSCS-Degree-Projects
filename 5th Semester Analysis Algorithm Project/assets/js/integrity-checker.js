/**
 * MerkleGuard Integrity Checker & Tamper Localization Module
 *
 * Implements:
 *   1. Root hash comparison between a stored reference Merkle Tree and a current Merkle Tree.
 *   2. Primary recursive subtree comparison LOCATE-TAMPER(a, b):
 *      - Assumes both trees are built over the SAME number of blocks n
 *        (identical tree topology), as specified in the project proposal.
 *      - When a subtree hash matches, exploration stops immediately (pruning).
 *      - Time Complexity: O(k log n) for k modified blocks, worst case O(n).
 *      - Space Complexity: O(log n) recursion stack depth.
 *   3. bruteForceCompare(refBlocks, curBlocks): O(n) block-by-block linear scan for
 *      educational comparison against the Merkle recursive approach.
 *   4. Structural fallback comparison when block counts differ (nRef !== nCur):
 *      - Detects additions, removals, and modified overlapping blocks while
 *        explicitly noting that recursive topology-matched descent does not apply.
 */

/**
 * Generates a unique lookup key for a tree node (used for SVG highlighting).
 *
 * @param {number} level
 * @param {number} index
 * @returns {string}
 */
export function nodeKey(level, index) {
    return `${level}:${index}`;
}

/**
 * BRUTE FORCE COMPARISON — O(n) linear scan.
 *
 * Compares leaf hashes from two Merkle trees block by block without any
 * tree-structure knowledge. This is the naive approach used as a teaching
 * contrast to the recursive Merkle LOCATE-TAMPER algorithm.
 *
 * Both trees must have the same block count (same topology). If they differ,
 * the overlap is compared and extra blocks on either side are reported.
 *
 * Time Complexity:  O(n) — visits every leaf exactly once.
 * Space Complexity: O(k) — stores only changed block records.
 *
 * @param {object} referenceTree
 * @param {object} currentTree
 * @param {Uint8Array[]} [referenceBlocks=[]]
 * @param {Uint8Array[]} [currentBlocks=[]]
 * @returns {{
 *   changedIndexes: number[],
 *   addedIndexes: number[],
 *   removedIndexes: number[],
 *   comparisonCount: number
 * }}
 */
export function bruteForceCompare(referenceTree, currentTree, referenceBlocks = [], currentBlocks = []) {
    const changedIndexes = [];
    const addedIndexes = [];
    const removedIndexes = [];
    let comparisonCount = 0;

    const refCount = referenceTree.isEmpty ? 0 : referenceTree.blockCount;
    const curCount = currentTree.isEmpty ? 0 : currentTree.blockCount;
    const minCount = Math.min(refCount, curCount);

    for (let i = 0; i < minCount; i++) {
        comparisonCount++;
        if (referenceTree.hexLevels[0][i] !== currentTree.hexLevels[0][i]) {
            changedIndexes.push(i);
        }
    }

    for (let i = refCount; i < curCount; i++) {
        addedIndexes.push(i);
    }
    for (let i = curCount; i < refCount; i++) {
        removedIndexes.push(i);
    }

    return { changedIndexes, addedIndexes, removedIndexes, comparisonCount };
}

/**
 * Compares a reference Merkle Tree against a current Merkle Tree and localizes modifications.
 *
 * @param {object} referenceTree
 * @param {object} currentTree
 * @param {Uint8Array[]} [referenceBlocks=[]]
 * @param {Uint8Array[]} [currentBlocks=[]]
 * @returns {{
 *   intact: boolean,
 *   status: 'DATA INTEGRITY VERIFIED' | 'DATA INTEGRITY COMPROMISED',
 *   summary: string,
 *   sameBlockCount: boolean,
 *   algorithmUsed: 'identical-roots' | 'recursive-locate-tamper' | 'structural-block-diff' | 'empty-check',
 *   referenceRoot: string | null,
 *   currentRoot: string | null,
 *   referenceBlockCount: number,
 *   currentBlockCount: number,
 *   modificationCount: number,
 *   modifiedBlocks: Array<{
 *     blockIndex: number,
 *     originalHash: string | null,
 *     currentHash: string | null,
 *     originalSize: number | null,
 *     currentSize: number | null,
 *     status: 'MODIFIED' | 'ADDED' | 'REMOVED'
 *   }>,
 *   addedBlocks: number[],
 *   removedBlocks: number[],
 *   comparisonsCount: number,
 *   prunedSubtrees: number,
 *   bruteForceComparisonCount: number,
 *   tamperedNodeKeys: Set<string>,
 *   matchedNodeKeys: Set<string>
 * }}
 */
export function compareTrees(
    referenceTree,
    currentTree,
    referenceBlocks = [],
    currentBlocks = []
) {
    if (!referenceTree || !currentTree) {
        throw new Error('Both referenceTree and currentTree must be provided.');
    }

    const tamperedNodeKeys = new Set();
    const matchedNodeKeys = new Set();

    // Case 0: Handle empty tree comparisons consistently
    if (referenceTree.isEmpty && currentTree.isEmpty) {
        return {
            intact: true,
            status: 'DATA INTEGRITY VERIFIED',
            summary: 'Both the reference and current datasets are empty (0 bytes, 0 blocks).',
            sameBlockCount: true,
            algorithmUsed: 'empty-check',
            referenceRoot: null,
            currentRoot: null,
            referenceBlockCount: 0,
            currentBlockCount: 0,
            modificationCount: 0,
            modifiedBlocks: [],
            addedBlocks: [],
            removedBlocks: [],
            comparisonsCount: 1,
            prunedSubtrees: 0,
            bruteForceComparisonCount: 0,
            tamperedNodeKeys,
            matchedNodeKeys
        };
    }

    if (referenceTree.isEmpty !== currentTree.isEmpty) {
        const modifiedBlocks = [];
        const addedBlocks = [];
        const removedBlocks = [];

        if (referenceTree.isEmpty) {
            for (let i = 0; i < currentTree.blockCount; i++) {
                addedBlocks.push(i);
                modifiedBlocks.push({
                    blockIndex: i,
                    originalHash: null,
                    currentHash: currentTree.hexLevels[0][i],
                    originalSize: null,
                    currentSize: currentBlocks[i]?.byteLength ?? null,
                    status: 'ADDED'
                });
            }
            for (let lvl = 0; lvl < currentTree.levels.length; lvl++) {
                for (let idx = 0; idx < currentTree.levels[lvl].length; idx++) {
                    tamperedNodeKeys.add(nodeKey(lvl, idx));
                }
            }
        } else {
            for (let i = 0; i < referenceTree.blockCount; i++) {
                removedBlocks.push(i);
                modifiedBlocks.push({
                    blockIndex: i,
                    originalHash: referenceTree.hexLevels[0][i],
                    currentHash: null,
                    originalSize: referenceBlocks[i]?.byteLength ?? null,
                    currentSize: null,
                    status: 'REMOVED'
                });
            }
        }

        return {
            intact: false,
            status: 'DATA INTEGRITY COMPROMISED',
            summary: referenceTree.isEmpty
                ? `Reference dataset was empty (0 blocks), while current dataset contains ${currentTree.blockCount} block(s).`
                : `Reference dataset had ${referenceTree.blockCount} block(s), while current dataset is empty (0 blocks).`,
            sameBlockCount: false,
            algorithmUsed: 'structural-block-diff',
            referenceRoot: referenceTree.rootHex,
            currentRoot: currentTree.rootHex,
            referenceBlockCount: referenceTree.blockCount,
            currentBlockCount: currentTree.blockCount,
            modificationCount: modifiedBlocks.length,
            modifiedBlocks,
            addedBlocks,
            removedBlocks,
            comparisonsCount: 1,
            prunedSubtrees: 0,
            bruteForceComparisonCount: 0,
            tamperedNodeKeys,
            matchedNodeKeys
        };
    }

    // Case 1: Root digests match -> O(1) verification
    if (referenceTree.rootHex === currentTree.rootHex) {
        const rootLevel = currentTree.levels.length - 1;
        matchedNodeKeys.add(nodeKey(rootLevel, 0));
        // Brute force would still compare all n blocks
        const bfCount = referenceTree.blockCount;
        return {
            intact: true,
            status: 'DATA INTEGRITY VERIFIED',
            summary:
                'The original and current data are identical under the selected hashing and chunking rules.',
            sameBlockCount: true,
            algorithmUsed: 'identical-roots',
            referenceRoot: referenceTree.rootHex,
            currentRoot: currentTree.rootHex,
            referenceBlockCount: referenceTree.blockCount,
            currentBlockCount: currentTree.blockCount,
            modificationCount: 0,
            modifiedBlocks: [],
            addedBlocks: [],
            removedBlocks: [],
            comparisonsCount: 1,
            prunedSubtrees: 1,
            bruteForceComparisonCount: bfCount,
            tamperedNodeKeys,
            matchedNodeKeys
        };
    }

    // Case 2: Roots differ & same block count -> Primary recursive LOCATE-TAMPER(a, b)
    if (referenceTree.blockCount === currentTree.blockCount) {
        const modifiedBlocks = [];
        let comparisonsCount = 0;
        let prunedSubtrees = 0;

        /**
         * Recursive LOCATE-TAMPER(level, index):
         * Compares node hashes at (level, index) in both trees.
         * Assumes identical block counts so both trees share the exact same topology.
         */
        function locateTamper(level, index) {
            comparisonsCount++;
            const refHex = referenceTree.hexLevels[level][index];
            const curHex = currentTree.hexLevels[level][index];

            if (refHex === curHex) {
                prunedSubtrees++;
                matchedNodeKeys.add(nodeKey(level, index));
                return;
            }

            tamperedNodeKeys.add(nodeKey(level, index));

            if (level === 0) {
                modifiedBlocks.push({
                    blockIndex: index,
                    originalHash: refHex,
                    currentHash: curHex,
                    originalSize: referenceBlocks[index]?.byteLength ?? null,
                    currentSize: currentBlocks[index]?.byteLength ?? null,
                    status: 'MODIFIED'
                });
                return;
            }

            const meta = currentTree.nodeMeta[level][index];
            if (meta.leftChildIndex !== null) {
                locateTamper(level - 1, meta.leftChildIndex);
            }
            if (meta.rightChildIndex !== null) {
                locateTamper(level - 1, meta.rightChildIndex);
            }
        }

        const rootLevel = currentTree.levels.length - 1;
        locateTamper(rootLevel, 0);

        // Run brute force in parallel for the comparison card
        const bf = bruteForceCompare(referenceTree, currentTree, referenceBlocks, currentBlocks);

        return {
            intact: false,
            status: 'DATA INTEGRITY COMPROMISED',
            summary:
                `Detected ${modifiedBlocks.length} modified block(s) out of ${currentTree.blockCount} using ` +
                `recursive subtree comparison (${comparisonsCount} node comparisons, ${prunedSubtrees} matching subtree(s) pruned).`,
            sameBlockCount: true,
            algorithmUsed: 'recursive-locate-tamper',
            referenceRoot: referenceTree.rootHex,
            currentRoot: currentTree.rootHex,
            referenceBlockCount: referenceTree.blockCount,
            currentBlockCount: currentTree.blockCount,
            modificationCount: modifiedBlocks.length,
            modifiedBlocks,
            addedBlocks: [],
            removedBlocks: [],
            comparisonsCount,
            prunedSubtrees,
            bruteForceComparisonCount: bf.comparisonCount,
            tamperedNodeKeys,
            matchedNodeKeys
        };
    }

    // Case 3: Block count changed (additions, removals, or size changes)
    const minCount = Math.min(referenceTree.blockCount, currentTree.blockCount);
    const modifiedBlocks = [];
    const addedBlocks = [];
    const removedBlocks = [];
    let comparisonsCount = 1; // Root comparison

    for (let i = 0; i < minCount; i++) {
        comparisonsCount++;
        const refHex = referenceTree.hexLevels[0][i];
        const curHex = currentTree.hexLevels[0][i];
        if (refHex !== curHex) {
            modifiedBlocks.push({
                blockIndex: i,
                originalHash: refHex,
                currentHash: curHex,
                originalSize: referenceBlocks[i]?.byteLength ?? null,
                currentSize: currentBlocks[i]?.byteLength ?? null,
                status: 'MODIFIED'
            });
            tamperedNodeKeys.add(nodeKey(0, i));
        } else {
            matchedNodeKeys.add(nodeKey(0, i));
        }
    }

    if (currentTree.blockCount > referenceTree.blockCount) {
        for (let i = referenceTree.blockCount; i < currentTree.blockCount; i++) {
            addedBlocks.push(i);
            modifiedBlocks.push({
                blockIndex: i,
                originalHash: null,
                currentHash: currentTree.hexLevels[0][i],
                originalSize: null,
                currentSize: currentBlocks[i]?.byteLength ?? null,
                status: 'ADDED'
            });
            tamperedNodeKeys.add(nodeKey(0, i));
        }
    } else {
        for (let i = currentTree.blockCount; i < referenceTree.blockCount; i++) {
            removedBlocks.push(i);
            modifiedBlocks.push({
                blockIndex: i,
                originalHash: referenceTree.hexLevels[0][i],
                currentHash: null,
                originalSize: referenceBlocks[i]?.byteLength ?? null,
                currentSize: null,
                status: 'REMOVED'
            });
        }
    }

    // Propagate tampered status upward in currentTree for clear visualization
    for (let lvl = 1; lvl < currentTree.levels.length; lvl++) {
        for (let idx = 0; idx < currentTree.levels[lvl].length; idx++) {
            const meta = currentTree.nodeMeta[lvl][idx];
            const leftTampered =
                meta.leftChildIndex !== null && tamperedNodeKeys.has(nodeKey(lvl - 1, meta.leftChildIndex));
            const rightTampered =
                meta.rightChildIndex !== null && tamperedNodeKeys.has(nodeKey(lvl - 1, meta.rightChildIndex));
            if (leftTampered || rightTampered) {
                tamperedNodeKeys.add(nodeKey(lvl, idx));
            } else {
                matchedNodeKeys.add(nodeKey(lvl, idx));
            }
        }
    }

    return {
        intact: false,
        status: 'DATA INTEGRITY COMPROMISED',
        summary:
            `Block count changed from ${referenceTree.blockCount} to ${currentTree.blockCount}. ` +
            `Because tree topology depends on block count, structural comparison reports ` +
            `${modifiedBlocks.filter((b) => b.status === 'MODIFIED').length} modified, ` +
            `${addedBlocks.length} added, and ${removedBlocks.length} removed block(s).`,
        sameBlockCount: false,
        algorithmUsed: 'structural-block-diff',
        referenceRoot: referenceTree.rootHex,
        currentRoot: currentTree.rootHex,
        referenceBlockCount: referenceTree.blockCount,
        currentBlockCount: currentTree.blockCount,
        modificationCount: modifiedBlocks.length,
        modifiedBlocks,
        addedBlocks,
        removedBlocks,
        comparisonsCount,
        prunedSubtrees: 0,
        bruteForceComparisonCount: comparisonsCount - 1, // overlapping blocks
        tamperedNodeKeys,
        matchedNodeKeys
    };
}
