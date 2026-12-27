import { createSuite, assert, assertEqual, assertRejects } from './assert.js';
import { chunkBytes, VALID_BLOCK_SIZES, DEFAULT_BLOCK_SIZE } from '../assets/js/chunker.js';
import { bytesToHex, utf8ToBytes } from '../assets/js/crypto.js';

export const chunkingSuite = createSuite('Data Input & Chunking');

chunkingSuite.test('Default block size is 1024 and presets include 256..4096', async () => {
    assertEqual(DEFAULT_BLOCK_SIZE, 1024, 'Default block size must be 1024');
    for (const s of [256, 512, 1024, 2048, 4096]) {
        assert(VALID_BLOCK_SIZES.includes(s), `Missing preset block size ${s}`);
    }
});

chunkingSuite.test('Empty input (0 bytes) produces 0 blocks consistently', async () => {
    const res = chunkBytes(new Uint8Array(0), 1024);
    assertEqual(res.originalSize, 0, 'Original size should be 0');
    assertEqual(res.totalBlocks, 0, 'Total blocks should be 0');
    assertEqual(res.finalBlockSize, 0, 'Final block size should be 0');
    assertEqual(res.blocks.length, 0, 'Blocks array should be empty');
});

chunkingSuite.test('Exact multiple and partial final block sizes', async () => {
    const exact = new Uint8Array(2048).fill(0x41);
    const r1 = chunkBytes(exact, 1024);
    assertEqual(r1.totalBlocks, 2, '2048/1024 should give 2 blocks');
    assertEqual(r1.fullBlocks, 2, 'Both blocks should be full');
    assertEqual(r1.finalBlockSize, 1024, 'Final block size should be 1024');

    const partial = new Uint8Array(1025).fill(0x42);
    const r2 = chunkBytes(partial, 1024);
    assertEqual(r2.totalBlocks, 2, '1025/1024 should give 2 blocks');
    assertEqual(r2.fullBlocks, 1, '1 full block');
    assertEqual(r2.finalBlockSize, 1, 'Final block size should be 1');
});

chunkingSuite.test('Binary bytes are preserved exactly without text decoding', async () => {
    // Includes 0x00 null byte and invalid UTF-8 bytes 0x80, 0xFF, 0xFE
    const binary = new Uint8Array([0x00, 0x80, 0xff, 0xfe, 0x10, 0x20, 0x7f, 0xc3]);
    const res = chunkBytes(binary, 3);
    assertEqual(res.totalBlocks, 3, '8 bytes / 3 = 3 blocks');
    assertEqual(bytesToHex(res.blocks[0]), '0080ff', 'Block 0 binary bytes altered');
    assertEqual(bytesToHex(res.blocks[1]), 'fe1020', 'Block 1 binary bytes altered');
    assertEqual(bytesToHex(res.blocks[2]), '7fc3', 'Block 2 binary bytes altered');
});

chunkingSuite.test('UTF-8 multi-byte characters split by byte length', async () => {
    const bytes = utf8ToBytes('€€'); // 3 + 3 = 6 bytes in UTF-8
    assertEqual(bytes.byteLength, 6, 'UTF-8 encoding length check');
    const res = chunkBytes(bytes, 4);
    assertEqual(res.totalBlocks, 2, '6 bytes / 4 = 2 blocks');
    assertEqual(res.blockSizes[0], 4, 'Block 0 size');
    assertEqual(res.blockSizes[1], 2, 'Block 1 size');
});

chunkingSuite.test('Invalid block sizes throw validation error', async () => {
    await assertRejects(async () => chunkBytes(new Uint8Array(10), 0), '0 block size must fail');
    await assertRejects(async () => chunkBytes(new Uint8Array(10), -256), 'Negative block size must fail');
    await assertRejects(async () => chunkBytes(new Uint8Array(10), 12.5), 'Non-integer block size must fail');
});
