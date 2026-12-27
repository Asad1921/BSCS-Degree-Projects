/**
 * MerkleGuard Proof Generator
 *
 * Implements GENERATE-PROOF(levels, i):
 *   Walks from leaf index i to the root, gathering sibling hashes via
 *   siblingIndex = currentIndex XOR 1 and recording LEFT/RIGHT positions.
 *   Promoted odd nodes (where siblingIndex >= level.length) are skipped
 *   without inventing fake sibling hashes.
 *
 * Time Complexity:  O(log n)
 * Space Complexity: O(log n) — at most ceil(log2(n)) sibling hashes.
 */

export const PROOF_SCHEMA_VERSION = '1.0.0';

/**
 * Generates a Merkle audit proof for a selected block index.
 *
 * @param {object} tree Built Merkle tree object from buildMerkleTree.
 * @param {number} blockIndex Zero-based block index.
 * @returns {{
 *   blockIndex: number,
 *   blockCount: number,
 *   treeHeight: number,
 *   leafHashHex: string,
 *   rootHex: string,
 *   maxPossibleProofLength: number,
 *   actualProofLength: number,
 *   pathNodes: Array<{ level: number, nodeIndex: number, siblingIndex: number | null }>,
 *   proofSteps: Array<{
 *     step: number,
 *     level: number,
 *     nodeIndex: number,
 *     siblingIndex: number,
 *     side: 'LEFT' | 'RIGHT',
 *     siblingHashBytes: Uint8Array,
 *     siblingHashHex: string
 *   }>
 * }}
 */
export function generateMerkleProof(tree, blockIndex) {
    if (!tree || tree.isEmpty) {
        throw new Error('Cannot generate a Merkle proof from an empty tree.');
    }
    if (!Number.isInteger(blockIndex) || blockIndex < 0 || blockIndex >= tree.blockCount) {
        throw new RangeError(
            `Block index ${blockIndex} out of bounds (valid range: 0..${tree.blockCount - 1}).`
        );
    }

    const proofSteps = [];
    const pathNodes = [];
    let currentIndex = blockIndex;
    let stepNumber = 1;

    // Traverse every level except the root level (levels.length - 1)
    for (let lvl = 0; lvl < tree.levels.length - 1; lvl++) {
        const levelHashes = tree.levels[lvl];
        const levelHex = tree.hexLevels[lvl];
        const siblingIndex = currentIndex ^ 1;

        if (siblingIndex < levelHashes.length) {
            const side = currentIndex % 2 === 0 ? 'RIGHT' : 'LEFT';
            proofSteps.push({
                step: stepNumber++,
                level: lvl,
                nodeIndex: currentIndex,
                siblingIndex,
                side,
                siblingHashBytes: new Uint8Array(levelHashes[siblingIndex]),
                siblingHashHex: levelHex[siblingIndex]
            });
            pathNodes.push({ level: lvl, nodeIndex: currentIndex, siblingIndex });
        } else {
            // Unpaired odd node promoted unchanged — no sibling exists at this level
            pathNodes.push({ level: lvl, nodeIndex: currentIndex, siblingIndex: null });
        }

        currentIndex = currentIndex >> 1;
    }

    // Include root node in pathNodes for visualization highlighting
    pathNodes.push({
        level: tree.levels.length - 1,
        nodeIndex: 0,
        siblingIndex: null
    });

    const maxPossibleProofLength =
        tree.blockCount <= 1 ? 0 : Math.ceil(Math.log2(tree.blockCount));

    return {
        blockIndex,
        blockCount: tree.blockCount,
        treeHeight: tree.height,
        leafHashHex: tree.hexLevels[0][blockIndex],
        rootHex: tree.rootHex,
        maxPossibleProofLength,
        actualProofLength: proofSteps.length,
        pathNodes,
        proofSteps
    };
}

/**
 * Serializes a Merkle proof into an exportable, human-readable JSON object.
 * Does not include raw binary Uint8Array instances.
 *
 * @param {ReturnType<typeof generateMerkleProof>} proof
 * @param {{ blockSize?: number, datasetName?: string, blockPreview?: string }} [metadata]
 * @returns {object}
 */
export function serializeProofToJson(proof, metadata = {}) {
    return {
        application: 'MerkleGuard',
        schemaVersion: PROOF_SCHEMA_VERSION,
        exportType: 'merkle-proof',
        exportedAt: new Date().toISOString(),
        hashAlgorithm: 'SHA-256 (0x00 leaf / 0x01 internal)',
        datasetName: metadata.datasetName || 'Untitled Dataset',
        chunkSizeBytes: metadata.blockSize ?? null,
        totalBlocks: proof.blockCount,
        blockIndex: proof.blockIndex,
        blockPreview: metadata.blockPreview ?? null,
        leafHash: proof.leafHashHex,
        merkleRoot: proof.rootHex,
        proofLength: proof.actualProofLength,
        proofSteps: proof.proofSteps.map((s) => ({
            step: s.step,
            level: s.level,
            side: s.side,
            siblingIndex: s.siblingIndex,
            siblingHash: s.siblingHashHex
        })),
        securityNotice:
            'Verification proves block membership relative to the supplied merkleRoot. ' +
            'It does not authenticate the origin or trustworthiness of the root itself (digital signatures are out of scope).'
    };
}
