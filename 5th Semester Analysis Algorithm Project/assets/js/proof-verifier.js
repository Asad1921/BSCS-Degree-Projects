/**
 * MerkleGuard Proof Verifier
 *
 * Implements VERIFY-PROOF(block, proof, expectedRoot):
 *   1. Compute leaf hash: h = H(0x00 || block).
 *   2. For each (sibling, side) in proof:
 *        - If side === 'RIGHT': h = H(0x01 || h || sibling)
 *        - If side === 'LEFT':  h = H(0x01 || sibling || h)
 *   3. Compare final computed root digest against expectedRoot.
 *
 * Time Complexity:  O(log n) hash operations (at most ceil(log2(n)) + 1 SHA-256 calls).
 * Space Complexity: O(1) extra memory beyond the current 32-byte digest.
 */

import { bytesToHex, hexToBytes, hashLeaf, hashInternal, isValidSha256Hex } from './crypto.js';

/**
 * Validates an imported JSON proof structure and normalizes its fields.
 * Rejects malformed, incomplete, or tampered JSON schemas before cryptographic verification.
 *
 * @param {unknown} rawData Parsed JSON object.
 * @returns {{
 *   validSchema: boolean,
 *   error?: string,
 *   normalized?: {
 *     expectedRoot: string,
 *     blockIndex: number | null,
 *     blockPreview: string | null,
 *     proofSteps: Array<{ step: number, level: number | null, side: 'LEFT' | 'RIGHT', siblingHashHex: string }>
 *   }
 * }}
 */
export function validateImportedProofJson(rawData) {
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
        return { validSchema: false, error: 'Proof JSON must be a non-null JSON object.' };
    }

    const expectedRoot = rawData.merkleRoot || rawData.expectedRoot || rawData.root;
    if (!isValidSha256Hex(expectedRoot)) {
        return {
            validSchema: false,
            error: 'Missing or invalid "merkleRoot" / "expectedRoot" (must be a 64-character SHA-256 hex digest).'
        };
    }

    const rawSteps = rawData.proofSteps ?? rawData.proof;
    if (!Array.isArray(rawSteps)) {
        return {
            validSchema: false,
            error: 'Missing or invalid "proofSteps" array.'
        };
    }

    const normalizedSteps = [];
    for (let i = 0; i < rawSteps.length; i++) {
        const item = rawSteps[i];
        if (!item || typeof item !== 'object') {
            return { validSchema: false, error: `Proof step #${i + 1} must be an object.` };
        }
        const side = typeof item.side === 'string' ? item.side.trim().toUpperCase() : '';
        if (side !== 'LEFT' && side !== 'RIGHT') {
            return {
                validSchema: false,
                error: `Proof step #${i + 1} has invalid "side" ("${item.side}"). Expected "LEFT" or "RIGHT".`
            };
        }
        const siblingHash = item.siblingHash || item.siblingHashHex || item.hash;
        if (!isValidSha256Hex(siblingHash)) {
            return {
                validSchema: false,
                error: `Proof step #${i + 1} has invalid sibling hash (must be 64 hexadecimal characters).`
            };
        }
        normalizedSteps.push({
            step: Number.isInteger(item.step) ? item.step : i + 1,
            level: Number.isInteger(item.level) ? item.level : null,
            side,
            siblingHashHex: siblingHash.trim().toLowerCase()
        });
    }

    const blockIndex = Number.isInteger(rawData.blockIndex) ? rawData.blockIndex : null;
    const blockPreview = typeof rawData.blockPreview === 'string' ? rawData.blockPreview : null;

    return {
        validSchema: true,
        normalized: {
            expectedRoot: expectedRoot.trim().toLowerCase(),
            blockIndex,
            blockPreview,
            proofSteps: normalizedSteps
        }
    };
}

/**
 * Independently verifies a Merkle proof for a raw block against an expected root.
 *
 * @param {Uint8Array} blockBytes Raw block bytes to verify.
 * @param {Array<{ side: 'LEFT' | 'RIGHT', siblingHashHex?: string, siblingHash?: string, siblingHashBytes?: Uint8Array, level?: number | null }>} proofSteps
 * @param {string} expectedRootHex Expected 64-char SHA-256 root hex string.
 * @returns {Promise<{
 *   valid: boolean,
 *   status: 'PROOF VALID' | 'PROOF INVALID',
 *   leafHashHex: string,
 *   computedRootHex: string,
 *   expectedRootHex: string,
 *   hashOpsCount: number,
 *   steps: Array<{
 *     step: number,
 *     operation: string,
 *     side: 'LEAF' | 'LEFT' | 'RIGHT',
 *     leftInputHex: string | null,
 *     rightInputHex: string | null,
 *     siblingHashHex: string | null,
 *     outputHashHex: string
 *   }>
 * }>}
 */
export async function verifyMerkleProof(blockBytes, proofSteps, expectedRootHex) {
    if (!(blockBytes instanceof Uint8Array)) {
        throw new TypeError('verifyMerkleProof expects blockBytes as a Uint8Array.');
    }
    if (!Array.isArray(proofSteps)) {
        throw new TypeError('verifyMerkleProof expects proofSteps as an array.');
    }
    if (!isValidSha256Hex(expectedRootHex)) {
        throw new Error('Expected root must be a valid 64-character SHA-256 hexadecimal string.');
    }

    const normalizedExpected = expectedRootHex.trim().toLowerCase();

    // Step 1: Compute leaf hash H(0x00 || blockBytes)
    let currentHashBytes = await hashLeaf(blockBytes);
    const leafHashHex = bytesToHex(currentHashBytes);
    let hashOpsCount = 1;

    const traceSteps = [
        {
            step: 0,
            operation: `H(0x00 || block[${blockBytes.byteLength} bytes])`,
            side: 'LEAF',
            leftInputHex: null,
            rightInputHex: null,
            siblingHashHex: null,
            outputHashHex: leafHashHex
        }
    ];

    // Step 2: Combine iteratively along the authentication path
    for (let i = 0; i < proofSteps.length; i++) {
        const entry = proofSteps[i];
        if (!entry || typeof entry !== 'object') {
            throw new Error(`Malformed proof step at index ${i}.`);
        }

        const side = typeof entry.side === 'string' ? entry.side.trim().toUpperCase() : '';
        if (side !== 'LEFT' && side !== 'RIGHT') {
            throw new Error(`Invalid sibling direction "${entry.side}" at proof step ${i + 1}.`);
        }

        let siblingBytes;
        let siblingHex;
        if (entry.siblingHashBytes instanceof Uint8Array && entry.siblingHashBytes.byteLength === 32) {
            siblingBytes = entry.siblingHashBytes;
            siblingHex = bytesToHex(siblingBytes);
        } else {
            const rawHex = entry.siblingHashHex || entry.siblingHash || entry.hash;
            if (!isValidSha256Hex(rawHex)) {
                throw new Error(`Invalid 64-char sibling hex digest at proof step ${i + 1}.`);
            }
            siblingHex = rawHex.trim().toLowerCase();
            siblingBytes = hexToBytes(siblingHex);
        }

        const currentHex = bytesToHex(currentHashBytes);
        let leftBytes;
        let rightBytes;
        let leftHex;
        let rightHex;

        if (side === 'RIGHT') {
            leftBytes = currentHashBytes;
            rightBytes = siblingBytes;
            leftHex = currentHex;
            rightHex = siblingHex;
        } else {
            leftBytes = siblingBytes;
            rightBytes = currentHashBytes;
            leftHex = siblingHex;
            rightHex = currentHex;
        }

        currentHashBytes = await hashInternal(leftBytes, rightBytes);
        hashOpsCount++;
        const outputHashHex = bytesToHex(currentHashBytes);

        traceSteps.push({
            step: i + 1,
            operation: `H(0x01 || ${side === 'RIGHT' ? 'current' : 'sibling'} || ${side === 'RIGHT' ? 'sibling' : 'current'})`,
            side,
            leftInputHex: leftHex,
            rightInputHex: rightHex,
            siblingHashHex: siblingHex,
            outputHashHex
        });
    }

    const computedRootHex = bytesToHex(currentHashBytes);
    const valid = computedRootHex === normalizedExpected;

    return {
        valid,
        status: valid ? 'PROOF VALID' : 'PROOF INVALID',
        leafHashHex,
        computedRootHex,
        expectedRootHex: normalizedExpected,
        hashOpsCount,
        steps: traceSteps
    };
}
