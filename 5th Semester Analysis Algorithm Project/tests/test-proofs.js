import { createSuite, assert, assertEqual, assertRejects } from './assert.js';
import { buildMerkleTree } from '../assets/js/merkle-tree.js';
import { generateMerkleProof, serializeProofToJson } from '../assets/js/proof-generator.js';
import { verifyMerkleProof, validateImportedProofJson } from '../assets/js/proof-verifier.js';
import { utf8ToBytes } from '../assets/js/crypto.js';

export const proofSuite = createSuite('Merkle Proof Generation & Verification');

function makeBlocks(count) {
    return Array.from({ length: count }, (_, i) => utf8ToBytes(`record-${i}-payload`));
}

proofSuite.test('Single-block tree proof has 0 siblings and verifies validly', async () => {
    const blocks = makeBlocks(1);
    const tree = await buildMerkleTree(blocks);
    const proof = generateMerkleProof(tree, 0);

    assertEqual(proof.actualProofLength, 0, 'Single-block proof has 0 siblings');
    const res = await verifyMerkleProof(blocks[0], proof.proofSteps, tree.rootHex);
    assert(res.valid, 'Single-block proof should verify');
    assertEqual(res.status, 'PROOF VALID', 'Status text');
});

proofSuite.test('First, middle, and last blocks verify in even (8-block) and odd (5, 7-block) trees', async () => {
    for (const n of [5, 7, 8]) {
        const blocks = makeBlocks(n);
        const tree = await buildMerkleTree(blocks);
        const maxSteps = Math.ceil(Math.log2(n));

        for (const idx of [0, Math.floor(n / 2), n - 1]) {
            const proof = generateMerkleProof(tree, idx);
            assert(
                proof.actualProofLength <= maxSteps,
                `Proof length ${proof.actualProofLength} exceeded ceil(log2(${n})) = ${maxSteps}`
            );
            const res = await verifyMerkleProof(blocks[idx], proof.proofSteps, tree.rootHex);
            assert(res.valid, `Proof failed for n=${n}, idx=${idx}`);
        }
    }
});

proofSuite.test('Invalid sibling hash, wrong expected root, and wrong block content all return PROOF INVALID', async () => {
    const blocks = makeBlocks(4);
    const tree = await buildMerkleTree(blocks);
    const proof = generateMerkleProof(tree, 1);

    // 1. Wrong block content
    const wrongBlockRes = await verifyMerkleProof(utf8ToBytes('tampered-block'), proof.proofSteps, tree.rootHex);
    assert(!wrongBlockRes.valid && wrongBlockRes.status === 'PROOF INVALID', 'Wrong block must fail');

    // 2. Wrong expected root
    const wrongRoot = '0'.repeat(64);
    const wrongRootRes = await verifyMerkleProof(blocks[1], proof.proofSteps, wrongRoot);
    assert(!wrongRootRes.valid && wrongRootRes.status === 'PROOF INVALID', 'Wrong root must fail');

    // 3. Tampered sibling hash
    const tamperedSteps = proof.proofSteps.map((s, idx) =>
        idx === 0 ? { ...s, siblingHashBytes: undefined, siblingHashHex: 'f'.repeat(64) } : s
    );
    const badSibRes = await verifyMerkleProof(blocks[1], tamperedSteps, tree.rootHex);
    assert(!badSibRes.valid && badSibRes.status === 'PROOF INVALID', 'Invalid sibling hash must fail');
});

proofSuite.test('Proof JSON export and imported JSON schema validation', async () => {
    const blocks = makeBlocks(5);
    const tree = await buildMerkleTree(blocks);
    const proof = generateMerkleProof(tree, 4);
    const jsonObj = serializeProofToJson(proof, { blockSize: 256, datasetName: 'test' });

    const validation = validateImportedProofJson(jsonObj);
    assert(validation.validSchema, 'Exported JSON must pass validation');

    const verifyImported = await verifyMerkleProof(
        blocks[4],
        validation.normalized.proofSteps,
        validation.normalized.expectedRoot
    );
    assert(verifyImported.valid, 'Imported JSON proof must verify');

    // Reject malformed payloads
    assert(!validateImportedProofJson(null).validSchema, 'Null rejected');
    assert(!validateImportedProofJson({ merkleRoot: 'short', proofSteps: [] }).validSchema, 'Short root rejected');
    assert(
        !validateImportedProofJson({
            merkleRoot: 'a'.repeat(64),
            proofSteps: [{ side: 'MIDDLE', siblingHash: 'b'.repeat(64) }]
        }).validSchema,
        'Invalid direction rejected'
    );

    await assertRejects(async () => generateMerkleProof(tree, 5), 'Out-of-bounds index throws');
});
