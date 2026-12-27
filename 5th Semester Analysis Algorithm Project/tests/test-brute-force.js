import { createSuite, assert, assertEqual } from './assert.js';
import { buildMerkleTree } from '../assets/js/merkle-tree.js';
import { compareTrees, bruteForceCompare } from '../assets/js/integrity-checker.js';
import { computeBlockDiff } from '../assets/js/block-diff.js';
import { utf8ToBytes } from '../assets/js/crypto.js';

export const bruteForceSuite = createSuite('Brute Force vs Merkle Comparison');

function makeBlocks(count, prefix = 'block') {
    return Array.from({ length: count }, (_, i) => utf8ToBytes(`${prefix}-${i}-data`));
}

bruteForceSuite.test('Brute force and Merkle find the same changed blocks in an 8-block tree', async () => {
    const refBlocks = makeBlocks(8);
    const curBlocks = makeBlocks(8);
    curBlocks[2] = utf8ToBytes('tampered-block-2');
    curBlocks[5] = utf8ToBytes('tampered-block-5');

    const refTree = await buildMerkleTree(refBlocks);
    const curTree = await buildMerkleTree(curBlocks);

    const merkleReport = compareTrees(refTree, curTree, refBlocks, curBlocks);
    const bf = bruteForceCompare(refTree, curTree, refBlocks, curBlocks);

    // Both find the same changed indexes
    const merkleChanged = merkleReport.modifiedBlocks.map((m) => m.blockIndex).sort((a, b) => a - b);
    const bfChanged = bf.changedIndexes.slice().sort((a, b) => a - b);
    assertEqual(merkleChanged.join(','), '2,5', 'Merkle finds blocks 2 and 5');
    assertEqual(bfChanged.join(','), '2,5', 'Brute force finds blocks 2 and 5');

    // Brute force must visit all n blocks
    assertEqual(bf.comparisonCount, 8, 'Brute force makes exactly n comparisons');

    // Merkle must make fewer comparisons
    assert(
        merkleReport.comparisonsCount < bf.comparisonCount,
        `Merkle (${merkleReport.comparisonsCount}) should need fewer comparisons than brute force (${bf.comparisonCount})`
    );
});

bruteForceSuite.test('Brute force and Merkle agree on a 5-block odd tree with 1 modification', async () => {
    const refBlocks = makeBlocks(5);
    const curBlocks = makeBlocks(5);
    curBlocks[4] = utf8ToBytes('tampered-last-block');

    const refTree = await buildMerkleTree(refBlocks);
    const curTree = await buildMerkleTree(curBlocks);

    const merkleReport = compareTrees(refTree, curTree, refBlocks, curBlocks);
    const bf = bruteForceCompare(refTree, curTree, refBlocks, curBlocks);

    assertEqual(merkleReport.modifiedBlocks[0].blockIndex, 4, 'Merkle finds block 4');
    assertEqual(bf.changedIndexes[0], 4, 'Brute force finds block 4');
    assertEqual(bf.comparisonCount, 5, 'Brute force makes 5 comparisons for n=5');
});

bruteForceSuite.test('Brute force and Merkle agree when no changes exist', async () => {
    const blocks = makeBlocks(6);
    const tree = await buildMerkleTree(blocks);

    const merkleReport = compareTrees(tree, tree, blocks, blocks);
    const bf = bruteForceCompare(tree, tree, blocks, blocks);

    assert(merkleReport.intact, 'Merkle reports intact');
    assertEqual(bf.changedIndexes.length, 0, 'Brute force finds 0 changes');
    // Merkle root match = O(1), so only 1 comparison vs n for brute force
    assertEqual(merkleReport.comparisonsCount, 1, 'Merkle uses O(1) root comparison');
    assertEqual(bf.comparisonCount, 6, 'Brute force still scans all 6 blocks');
    assertEqual(merkleReport.bruteForceComparisonCount, 6, 'Report records brute force count');
});

bruteForceSuite.test('char-level diff: "asad khan" vs "asad khann" detects one added character', () => {
    const original = utf8ToBytes('asad khan');
    const current  = utf8ToBytes('asad khann');

    const diff = computeBlockDiff(original, current);
    assert(!diff.isBinary, 'Should be text mode');
    assertEqual(diff.changedCount, 1, 'One extra character detected');

    // The added segment should be 'n'
    const addedSegs = diff.segments.filter((s) => s.type === 'added');
    assertEqual(addedSegs.length, 1, 'One added segment');
    assertEqual(addedSegs[0].currentChars, 'n', 'Added char is "n"');
});

bruteForceSuite.test('char-level diff: "hello" vs "hXllo" detects one changed character', () => {
    const original = utf8ToBytes('hello');
    const current  = utf8ToBytes('hXllo');

    const diff = computeBlockDiff(original, current);
    assert(!diff.isBinary, 'Text mode');
    assertEqual(diff.changedCount, 1, '1 changed char');

    const changedSegs = diff.segments.filter((s) => s.type === 'changed');
    assertEqual(changedSegs[0].originalChars, 'e', 'Original char e');
    assertEqual(changedSegs[0].currentChars, 'X', 'Changed to X');
});

bruteForceSuite.test('char-level diff: identical blocks produce 0 changed positions', () => {
    const bytes = utf8ToBytes('MerkleGuard test block content');
    const diff = computeBlockDiff(bytes, bytes);
    assert(!diff.isBinary, 'Text mode');
    assertEqual(diff.changedCount, 0, 'No changes in identical blocks');
    assert(diff.segments.every((s) => s.type === 'same'), 'All segments are same');
});

bruteForceSuite.test('char-level diff: binary bytes return isBinary=true with hex snippets', () => {
    const orig = new Uint8Array([0xFF, 0xFE, 0x00, 0x01, 0x80]);
    const cur  = new Uint8Array([0xFF, 0xFE, 0x00, 0x02, 0x80]);

    const diff = computeBlockDiff(orig, cur);
    assert(diff.isBinary, 'Binary mode for non-UTF-8 bytes');
    assertEqual(diff.changedCount, 1, '1 changed byte');
    assert(diff.hexSnippets.length >= 1, 'At least one hex snippet');
});
