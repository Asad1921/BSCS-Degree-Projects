/**
 * MerkleGuard Automated Test & Cross-Language Parity Runner (Node 20+)
 *
 * Runs:
 *   1. All 6 JavaScript ES module unit test suites (using Node's native Web Crypto API)
 *   2. Cross-language parity checks comparing JS Web Crypto Merkle roots, leaf hashes,
 *      and proof steps directly against the compiled C++17 binary (`../cpp/merkleguard_cli`)
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { hashingSuite } from './test-hashing.js';
import { chunkingSuite } from './test-chunking.js';
import { merkleTreeSuite } from './test-merkle-tree.js';
import { proofSuite } from './test-proofs.js';
import { tamperSuite } from './test-tamper.js';
import { updateSuite } from './test-update.js';
import { bruteForceSuite } from './test-brute-force.js';
import { authHelperSuite } from './test-auth-helpers.js';

import { chunkBytes } from '../assets/js/chunker.js';
import { buildMerkleTree } from '../assets/js/merkle-tree.js';
import { generateMerkleProof } from '../assets/js/proof-generator.js';
import { utf8ToBytes } from '../assets/js/crypto.js';
import { SAMPLE_DATASETS } from '../assets/js/samples.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cppBinary = path.resolve(__dirname, '../cpp/merkleguard_cli');

async function runJsSuites() {
    const suites = [
        hashingSuite,
        chunkingSuite,
        merkleTreeSuite,
        proofSuite,
        tamperSuite,
        updateSuite,
        bruteForceSuite,
        authHelperSuite
    ];

    let totalPassed = 0;
    let totalFailed = 0;

    for (const suite of suites) {
        const res = await suite.run();
        console.log(`\n=== ${res.name} ===`);
        for (const item of res.results) {
            if (item.passed) {
                console.log(`  [PASS] ${item.label}`);
                totalPassed++;
            } else {
                console.log(`  [FAIL] ${item.label}\n         ${item.error}`);
                totalFailed++;
            }
        }
    }

    return { totalPassed, totalFailed };
}

async function runCrossLanguageParity() {
    console.log('\n=== Cross-Language Parity (JavaScript Web Crypto vs C++17 CLI) ===');
    if (!existsSync(cppBinary)) {
        console.log(`  [SKIP] C++ binary not found at ${cppBinary}`);
        return { passed: 0, failed: 1 };
    }

    const testCases = [
        { label: 'Empty input (0 bytes, 1024 B)', bytes: new Uint8Array(0), blockSize: 1024 },
        { label: 'Single block ("Hello MerkleGuard", 1024 B)', bytes: utf8ToBytes('Hello MerkleGuard'), blockSize: 1024 },
        { label: 'Odd 3-block UTF-8 ("Hello MerkleGuard!", 7 B)', bytes: utf8ToBytes('Hello MerkleGuard!'), blockSize: 7 },
        {
            label: 'Binary bytes with 0x00 and 0xFF (5 blocks, 3 B)',
            bytes: new Uint8Array([0x00, 0x01, 0xff, 0xfe, 0x80, 0x7f, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0xaa]),
            blockSize: 3
        },
        {
            label: 'Sample 4-Block Proposal Demo (256 B)',
            bytes: utf8ToBytes(SAMPLE_DATASETS[0].buildText()),
            blockSize: 256
        },
        {
            label: 'Sample 5-Block Odd Demo (256 B)',
            bytes: utf8ToBytes(SAMPLE_DATASETS[1].buildText()),
            blockSize: 256
        }
    ];

    let passed = 0;
    let failed = 0;

    for (const tc of testCases) {
        const chunked = chunkBytes(tc.bytes, tc.blockSize);
        const jsTree = await buildMerkleTree(chunked.blocks);

        const proc = spawnSync(cppBinary, ['--parity', String(tc.blockSize)], {
            input: Buffer.from(tc.bytes),
            encoding: 'utf8'
        });

        if (proc.status !== 0) {
            console.log(`  [FAIL] ${tc.label} — C++ process exited ${proc.status}: ${proc.stderr}`);
            failed++;
            continue;
        }

        const lines = proc.stdout.trim().split('\n');
        const kv = {};
        for (const l of lines) {
            const eq = l.indexOf('=');
            if (eq > 0) {
                kv[l.slice(0, eq)] = l.slice(eq + 1).trim();
            }
        }

        const jsRoot = jsTree.isEmpty ? 'null' : jsTree.rootHex;
        const cppRoot = kv.root;
        const blockMatch = Number(kv.blockCount) === jsTree.blockCount;
        const heightMatch = Number(kv.height) === jsTree.height;
        const rootMatch = cppRoot === jsRoot;

        let leafMatch = true;
        for (let i = 0; i < jsTree.blockCount; i++) {
            if (kv[`leaf[${i}]`] !== jsTree.hexLevels[0][i]) {
                leafMatch = false;
                break;
            }
        }

        let proofMatch = true;
        if (!jsTree.isEmpty) {
            const jsProof = generateMerkleProof(jsTree, 0);
            if (Number(kv.proof0Len) !== jsProof.actualProofLength) {
                proofMatch = false;
            } else {
                for (let i = 0; i < jsProof.actualProofLength; i++) {
                    const expectedStep = `${jsProof.proofSteps[i].side}:${jsProof.proofSteps[i].siblingHashHex}`;
                    if (kv[`proof0[${i}]`] !== expectedStep) {
                        proofMatch = false;
                        break;
                    }
                }
            }
        }

        if (blockMatch && heightMatch && rootMatch && leafMatch && proofMatch) {
            console.log(`  [PASS] ${tc.label} -> root=${jsRoot.slice(0, 16)}...`);
            passed++;
        } else {
            console.log(`  [FAIL] ${tc.label}`);
            console.log(`         JS  root=${jsRoot} blocks=${jsTree.blockCount} height=${jsTree.height}`);
            console.log(`         C++ root=${cppRoot} blocks=${kv.blockCount} height=${kv.height}`);
            failed++;
        }
    }

    return { passed, failed };
}

const js = await runJsSuites();
const parity = await runCrossLanguageParity();

const totalPassed = js.totalPassed + parity.passed;
const totalFailed = js.totalFailed + parity.failed;

console.log(`\n=============================================`);
console.log(`TOTAL RESULTS: ${totalPassed} passed, ${totalFailed} failed`);
console.log(`=============================================`);

process.exit(totalFailed === 0 ? 0 : 1);
