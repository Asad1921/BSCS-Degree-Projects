import { createSuite, assert, assertEqual } from './assert.js';
import { buildMerkleTree } from '../assets/js/merkle-tree.js';
import { hashLeaf, hashInternal, bytesToHex, utf8ToBytes } from '../assets/js/crypto.js';

export const merkleTreeSuite = createSuite('Merkle Tree Construction & Odd Promotion');

function makeBlocks(count) {
    return Array.from({ length: count }, (_, i) => utf8ToBytes(`block-${i}`));
}

merkleTreeSuite.test('Empty input (0 blocks) returns consistent empty tree', async () => {
    const tree = await buildMerkleTree([]);
    assert(tree.isEmpty, 'Empty tree flag must be true');
    assertEqual(tree.blockCount, 0, 'Block count must be 0');
    assertEqual(tree.root, null, 'Root must be null');
    assertEqual(tree.rootHex, null, 'Root hex must be null');
    assertEqual(tree.levels.length, 0, 'Levels must be empty');
});

merkleTreeSuite.test('Single-block tree (1 block): root equals leaf hash', async () => {
    const blocks = makeBlocks(1);
    const tree = await buildMerkleTree(blocks);
    const expectedLeaf = bytesToHex(await hashLeaf(blocks[0]));

    assert(!tree.isEmpty, 'Single-block tree is not empty');
    assertEqual(tree.blockCount, 1, 'Block count = 1');
    assertEqual(tree.height, 0, 'Height = 0');
    assertEqual(tree.levels.length, 1, '1 level');
    assertEqual(tree.rootHex, expectedLeaf, 'Root must equal H(0x00 || block0)');
});

merkleTreeSuite.test('2-block and 4-block balanced trees compute exact internal hashes', async () => {
    const b2 = makeBlocks(2);
    const t2 = await buildMerkleTree(b2);
    const h0 = await hashLeaf(b2[0]);
    const h1 = await hashLeaf(b2[1]);
    const expectedRoot2 = bytesToHex(await hashInternal(h0, h1));
    assertEqual(t2.height, 1, '2-block height');
    assertEqual(t2.rootHex, expectedRoot2, '2-block root mismatch');

    const b4 = makeBlocks(4);
    const t4 = await buildMerkleTree(b4);
    assertEqual(t4.height, 2, '4-block height');
    assertEqual(t4.totalNodes, 7, '4-block total nodes = 4 + 2 + 1 = 7');
    assertEqual(t4.promotedCount, 0, 'No promoted nodes in power-of-two tree');
});

merkleTreeSuite.test('3-block tree promotes unpaired node unchanged (NO duplication)', async () => {
    const b3 = makeBlocks(3);
    const t3 = await buildMerkleTree(b3);

    assertEqual(t3.levels.length, 3, '3-block tree has 3 levels: [3, 2, 1]');
    assertEqual(t3.levels[0].length, 3, 'Level 0 has 3 leaves');
    assertEqual(t3.levels[1].length, 2, 'Level 1 has 2 nodes');
    assertEqual(t3.levels[2].length, 1, 'Level 2 has 1 root');

    // Level 1[1] must equal Level 0[2] unchanged, NOT H(0x01 || L2 || L2)!
    assertEqual(t3.hexLevels[1][1], t3.hexLevels[0][2], 'Odd node must be promoted unchanged');
    assert(t3.nodeMeta[1][1].promoted, 'Promoted metadata flag must be true');

    const dupHash = bytesToHex(await hashInternal(t3.levels[0][2], t3.levels[0][2]));
    assert(t3.hexLevels[1][1] !== dupHash, 'Odd node must NOT be duplicated and hashed');
});

merkleTreeSuite.test('5, 7, 8, and 11 block trees satisfy level counts, height, and < 2n bound', async () => {
    for (const n of [5, 7, 8, 11]) {
        const tree = await buildMerkleTree(makeBlocks(n));
        const expectedHeight = Math.ceil(Math.log2(n));
        assertEqual(tree.height, expectedHeight, `Height mismatch for n=${n}`);
        assert(tree.totalNodes < 2 * n, `Total nodes (${tree.totalNodes}) must be < 2n (${2 * n})`);
        assertEqual(tree.rootHex.length, 64, `Root hex must be 64 chars for n=${n}`);
    }

    const t5 = await buildMerkleTree(makeBlocks(5));
    // Levels: [5, 3, 2, 1]
    assertEqual(t5.levels.map((l) => l.length).join(','), '5,3,2,1', '5-block level widths');
    assertEqual(t5.hexLevels[1][2], t5.hexLevels[0][4], '5-block: L0[4] promoted to L1[2]');
    assertEqual(t5.hexLevels[2][1], t5.hexLevels[1][2], '5-block: L1[2] promoted to L2[1]');
});
