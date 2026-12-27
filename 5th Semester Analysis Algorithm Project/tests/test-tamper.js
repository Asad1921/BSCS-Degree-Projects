import { createSuite, assert, assertEqual } from './assert.js';
import { buildMerkleTree } from '../assets/js/merkle-tree.js';
import { compareTrees } from '../assets/js/integrity-checker.js';
import { chunkBytes } from '../assets/js/chunker.js';
import { utf8ToBytes } from '../assets/js/crypto.js';

export const tamperSuite = createSuite('Tamper Detection & Localization');

function makeBlocks(count) {
    return Array.from({ length: count }, (_, i) => utf8ToBytes(`chunk-${i}-original`));
}

tamperSuite.test('Identical trees report DATA INTEGRITY VERIFIED with O(1) root check', async () => {
    const blocksA = makeBlocks(8);
    const blocksB = makeBlocks(8);
    const treeA = await buildMerkleTree(blocksA);
    const treeB = await buildMerkleTree(blocksB);

    const report = compareTrees(treeA, treeB, blocksA, blocksB);
    assert(report.intact, 'Identical data must be intact');
    assertEqual(report.status, 'DATA INTEGRITY VERIFIED', 'Status string');
    assertEqual(report.modificationCount, 0, 'Zero modifications');
    assertEqual(report.comparisonsCount, 1, 'Only root compared');
});

tamperSuite.test('Single modified block (first, middle, last) is localized with subtree pruning', async () => {
    const blocksRef = makeBlocks(8);
    const treeRef = await buildMerkleTree(blocksRef);

    for (const targetIdx of [0, 3, 7]) {
        const blocksCur = makeBlocks(8);
        blocksCur[targetIdx] = utf8ToBytes(`chunk-${targetIdx}-TAMPERED`);
        const treeCur = await buildMerkleTree(blocksCur);

        const report = compareTrees(treeRef, treeCur, blocksRef, blocksCur);
        assert(!report.intact, 'Tampered tree must not be intact');
        assertEqual(report.status, 'DATA INTEGRITY COMPROMISED', 'Status string');
        assertEqual(report.algorithmUsed, 'recursive-locate-tamper', 'Must use recursive localization');
        assertEqual(report.modifiedBlocks.length, 1, 'Exactly 1 block modified');
        assertEqual(report.modifiedBlocks[0].blockIndex, targetIdx, `Wrong localized index for ${targetIdx}`);
        assert(report.prunedSubtrees >= 3, 'Must prune matching subtrees');
    }
});

tamperSuite.test('Multiple modified blocks are all reported accurately', async () => {
    const blocksRef = makeBlocks(7); // odd-sized tree
    const treeRef = await buildMerkleTree(blocksRef);

    const blocksCur = makeBlocks(7);
    blocksCur[1] = utf8ToBytes('tampered-1');
    blocksCur[4] = utf8ToBytes('tampered-4');
    blocksCur[6] = utf8ToBytes('tampered-6');
    const treeCur = await buildMerkleTree(blocksCur);

    const report = compareTrees(treeRef, treeCur, blocksRef, blocksCur);
    assert(!report.intact, 'Compromised');
    assertEqual(
        report.modifiedBlocks.map((m) => m.blockIndex).join(','),
        '1,4,6',
        'All 3 modified blocks must be localized in order'
    );
});

tamperSuite.test('Block added, block removed, and different file sizes report structural changes', async () => {
    const blocks4 = makeBlocks(4);
    const blocks5 = makeBlocks(5);
    const blocks2 = makeBlocks(2);

    const t4 = await buildMerkleTree(blocks4);
    const t5 = await buildMerkleTree(blocks5);
    const t2 = await buildMerkleTree(blocks2);

    const addReport = compareTrees(t4, t5, blocks4, blocks5);
    assert(!addReport.intact && !addReport.sameBlockCount, 'Added block detected');
    assertEqual(addReport.addedBlocks.join(','), '4', 'Block #4 reported as added');

    const remReport = compareTrees(t4, t2, blocks4, blocks2);
    assert(!remReport.intact && !remReport.sameBlockCount, 'Removed blocks detected');
    assertEqual(remReport.removedBlocks.join(','), '2,3', 'Blocks #2,#3 reported as removed');

    // Different file sizes under same chunker
    const c1 = chunkBytes(new Uint8Array(600).fill(1), 256);
    const c2 = chunkBytes(new Uint8Array(900).fill(1), 256);
    const tc1 = await buildMerkleTree(c1.blocks);
    const tc2 = await buildMerkleTree(c2.blocks);
    const sizeReport = compareTrees(tc1, tc2, c1.blocks, c2.blocks);
    assert(!sizeReport.intact, 'Different file size detected');
    assert(sizeReport.addedBlocks.includes(3), 'Extra block reported');
});
