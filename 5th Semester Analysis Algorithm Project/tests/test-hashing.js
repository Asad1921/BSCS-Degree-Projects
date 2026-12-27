import { createSuite, assert, assertEqual, assertRejects } from './assert.js';
import {
    sha256,
    hashLeaf,
    hashInternal,
    bytesToHex,
    hexToBytes,
    utf8ToBytes,
    concatBytes
} from '../assets/js/crypto.js';

export const hashingSuite = createSuite('SHA-256 & Domain Separation');

hashingSuite.test('SHA-256 empty input matches NIST vector', async () => {
    const digest = await sha256(new Uint8Array(0));
    assertEqual(
        bytesToHex(digest),
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        'Empty SHA-256 mismatch'
    );
});

hashingSuite.test('SHA-256 "abc" matches NIST vector', async () => {
    const digest = await sha256(utf8ToBytes('abc'));
    assertEqual(
        bytesToHex(digest),
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        '"abc" SHA-256 mismatch'
    );
});

hashingSuite.test('SHA-256 standard 448-bit longer vector matches NIST', async () => {
    const msg = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';
    const digest = await sha256(utf8ToBytes(msg));
    assertEqual(
        bytesToHex(digest),
        '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
        '448-bit SHA-256 mismatch'
    );
});

hashingSuite.test('Leaf hashing prepends single binary byte 0x00 (not text "0x00")', async () => {
    const block = utf8ToBytes('Hello MerkleGuard');
    const leafDigest = await hashLeaf(block);
    const manualPrefixed = concatBytes(new Uint8Array([0x00]), block);
    const manualDigest = await sha256(manualPrefixed);
    const rawDigest = await sha256(block);

    assertEqual(bytesToHex(leafDigest), bytesToHex(manualDigest), 'Leaf hash must equal H(0x00 || block)');
    assert(bytesToHex(leafDigest) !== bytesToHex(rawDigest), 'Leaf hash must differ from unprefixed hash');
});

hashingSuite.test('Internal hashing concatenates 0x01 || raw 32-byte left || raw 32-byte right', async () => {
    const left = await hashLeaf(utf8ToBytes('A'));
    const right = await hashLeaf(utf8ToBytes('B'));
    const internal = await hashInternal(left, right);

    // Must match H(0x01 || left32 || right32) — 65 bytes total
    const raw65 = concatBytes(new Uint8Array([0x01]), left, right);
    assertEqual(raw65.byteLength, 65, 'Internal hash input must be 65 bytes');
    const expected = await sha256(raw65);
    assertEqual(bytesToHex(internal), bytesToHex(expected), 'Internal hash mismatch');

    // Must NOT match hashing ASCII hex strings
    const wrongHexConcat = utf8ToBytes('0x01' + bytesToHex(left) + bytesToHex(right));
    const wrongDigest = await sha256(wrongHexConcat);
    assert(bytesToHex(internal) !== bytesToHex(wrongDigest), 'Must not hash hex strings');
});

hashingSuite.test('Hex conversion roundtrip and validation', async () => {
    const sample = new Uint8Array([0x00, 0x01, 0x0f, 0x80, 0xff]);
    const hex = bytesToHex(sample);
    assertEqual(hex, '00010f80ff', 'Hex formatting mismatch');
    const back = hexToBytes(hex);
    assertEqual(bytesToHex(back), hex, 'Hex roundtrip mismatch');

    await assertRejects(async () => hexToBytes('xyz'), 'Invalid hex should throw');
    await assertRejects(
        async () => hashInternal(new Uint8Array(16), new Uint8Array(32)),
        'Non-32-byte internal input should throw'
    );
});
