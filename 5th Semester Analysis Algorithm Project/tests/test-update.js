import { createSuite, assert, assertEqual, assertRejects } from './assert.js';
import { buildMerkleTree, updateBlockInTree } from '../assets/js/merkle-tree.js';
import { utf8ToBytes } from '../assets/js/crypto.js';

export const updateSuite = createSuite('Single-Block Update O(log n)');

function makeBlocks(count) {
    return Array.from({ length: count }, (_, i) => utf8ToBytes(`block-${i}-data`));
}

updateSuite.test('Single-block update matches full rebuild across even (8) and odd (5) trees', async () => {
    for (const [n, targetIdx] of [[8, 2], [5, 4], [5, 1], [1, 0]]) {
        const blocks = makeBlocks(n);
        const origTree = await buildMerkleTree(blocks);

        const newBytes = utf8ToBytes(`updated-block-${targetIdx}`);
        const upd = await updateBlockInTree(origTree, blocks, targetIdx, newBytes);

        // Rebuild completely from scratch on updated blocks
        const fullRebuild = await buildMerkleTree(upd.blocks);

        assertEqual(upd.updatedRoot, fullRebuild.rootHex, `Updated root must match rebuild for n=${n}, idx=${targetIdx}`);
        assertEqual(upd.tree.levels.length, fullRebuild.levels.length, 'Level count match');

        for (let lvl = 0; lvl < fullRebuild.levels.length; lvl++) {
            for (let idx = 0; idx < fullRebuild.levels[lvl].length; idx++) {
                assertEqual(
                    upd.tree.hexLevels[lvl][idx],
                    fullRebuild.hexLevels[lvl][idx],
                    `Node mismatch at L${lvl}[${idx}] for n=${n}`
                );
            }
        }
    }
});

updateSuite.test('Unaffected sibling branches remain unchanged and hashesRecomputed <= height + 1', async () => {
    const blocks = makeBlocks(8);
    const origTree = await buildMerkleTree(blocks);
    const upd = await updateBlockInTree(origTree, blocks, 1, utf8ToBytes('changed-1'));

    // Right half of the tree (leaves 4..7 and internal L1[2], L1[3], L2[1]) must stay identical
    assertEqual(upd.tree.hexLevels[2][1], origTree.hexLevels[2][1], 'Right subtree root preserved');
    assertEqual(upd.tree.hexLevels[1][1], origTree.hexLevels[1][1], 'Sibling internal node L1[1] preserved');
    assertEqual(upd.tree.hexLevels[0][0], origTree.hexLevels[0][0], 'Sibling leaf L0[0] preserved');
    assert(upd.tree.hexLevels[0][1] !== origTree.hexLevels[0][1], 'Updated leaf changed');
    assert(upd.updatedRoot !== upd.previousRoot, 'Root changed');
    assert(upd.hashesRecomputed <= origTree.height + 1, 'Recomputed hashes bounded by O(log n)');
    assert(upd.preservedNodesCount > 0, 'Preserved nodes counted');
});

updateSuite.test('Out-of-bounds or empty-tree updates reject cleanly', async () => {
    const emptyTree = await buildMerkleTree([]);
    await assertRejects(
        async () => updateBlockInTree(emptyTree, [], 0, utf8ToBytes('x')),
        'Updating empty tree must throw'
    );

    const blocks = makeBlocks(3);
    const tree3 = await buildMerkleTree(blocks);
    await assertRejects(
        async () => updateBlockInTree(tree3, blocks, 3, utf8ToBytes('x')),
        'Out-of-bounds block index must throw'
    );
});
