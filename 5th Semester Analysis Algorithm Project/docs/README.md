# MerkleGuard — Project Documentation

**Course:** Analysis of Algorithms (CSC-232) · Namal University Mianwali · Group AoA-Fall-7  
**Type:** Client-side browser application + standalone C++17 CLI companion

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Core Algorithms](#core-algorithms)
4. [JavaScript Module Reference](#javascript-module-reference)
5. [C++17 CLI Companion](#c17-cli-companion)
6. [Running the Application](#running-the-application)
7. [Running the Test Suite](#running-the-test-suite)
8. [Complexity Analysis Summary](#complexity-analysis-summary)
9. [Security Design Decisions](#security-design-decisions)

---

## Overview

MerkleGuard is a web-based data-integrity verifier built entirely in vanilla ES6+ JavaScript with **zero runtime dependencies**. It implements the full Merkle tree pipeline — input chunking, SHA-256 hashing via the browser Web Crypto API, tree construction, audit proof generation and verification, tamper localization, and single-block O(log n) updates — running 100 % client-side so no data ever leaves the browser.

The companion C++17 command-line tool (`cpp/merkleguard_cli`) implements the same algorithms independently for academic cross-language parity verification and runs identically on Linux, macOS, and Windows (MinGW/MSYS2).

---

## Architecture

```
MerkleGuard/
├── index.html                   Single-page application shell (12 view panels)
├── assets/
│   ├── css/
│   │   ├── style.css            CSS custom properties, layout grid, typography
│   │   ├── dashboard.css        Dashboard KPI card overrides and page-level layouts
│   │   └── components.css       All reusable UI components (buttons, tables, SVG tree, charts)
│   └── js/
│       ├── crypto.js            SHA-256 wrapper, domain-separated leaf / internal hashing
│       ├── chunker.js           Fixed-size byte chunking, file reading, block size validation
│       ├── merkle-tree.js       BUILD-TREE and UPDATE-BLOCK algorithms
│       ├── proof-generator.js   GENERATE-PROOF (sibling = idx XOR 1)
│       ├── proof-verifier.js    VERIFY-PROOF and imported JSON schema validation
│       ├── integrity-checker.js Root comparison + recursive LOCATE-TAMPER + structural diff
│       ├── tree-visualizer.js   SVG-based interactive Merkle tree renderer
│       ├── benchmark.js         In-browser timing suite (build, proof, verify, update, tamper)
│       ├── exporter.js          JSON / CSV export builders and artifact validation
│       ├── samples.js           Three deterministic demo datasets (4-block, 5-block, 8-block)
│       ├── storage.js           Session-state factory and localStorage theme persistence
│       ├── router.js            Hash-based client-side router (12 named routes)
│       ├── ui.js                Toast notifications, confirm dialog, clipboard, chart renderer
│       └── app.js               Main application controller wiring all 12 modules
├── tests/
│   ├── assert.js                Lightweight zero-dependency test helper (Browser & Node 20+)
│   ├── run-all.mjs              Automated JS + cross-language parity runner (Node 20+)
│   ├── test-hashing.js          SHA-256 NIST vectors and domain-separation checks
│   ├── test-chunking.js         Chunker correctness, edge cases, and validation
│   ├── test-merkle-tree.js      Tree construction, odd-node promotion, and size invariants
│   ├── test-proofs.js           Proof generation, verification, and JSON schema validation
│   ├── test-tamper.js           Tamper detection accuracy, localization, and structural diffs
│   └── test-update.js           Single-block update O(log n) correctness
├── cpp/
│   ├── sha256.h / .cpp          FIPS 180-4 SHA-256, leaf/internal prefix hashing
│   ├── merkle_tree.h / .cpp     BlockList, MerkleTree (build + update), no std::vector
│   ├── proof.h / .cpp           MerkleProof generation and step verification
│   ├── integrity_checker.h/.cpp Root compare, recursive LOCATE-TAMPER, structural diff
│   ├── main.cpp                 10-option interactive menu, --self-test, --parity mode
│   └── README.md                C++ build and usage instructions
└── docs/
    └── README.md                This file
```

---

## Core Algorithms

### 1. BUILD-TREE(blocks[0..n-1])

```
Input:  n byte-array blocks
Output: Merkle tree with levels[0..h], root digest

1. For i in 0..n-1:
     levels[0][i] = H(0x00 || blocks[i])          // leaf hashing

2. level = 0
   While |levels[level]| > 1:
     For i in 0, 2, 4, ...:
       If i+1 < |levels[level]|:
         levels[level+1][i>>1] = H(0x01 || levels[level][i] || levels[level][i+1])
       Else:                                        // odd final node
         levels[level+1][i>>1] = levels[level][i]  // promote unchanged (no duplication)
     level++

3. root = levels[level][0]
```

**Time:** Θ(n) hash operations (Master Theorem Case 1: T(n) = 2T(n/2) + Θ(1) ⇒ T(n) = Θ(n))  
**Space:** Θ(n) hash digests across ⌈log₂ n⌉ + 1 levels

### 2. GENERATE-PROOF(levels, i)

```
Input:  Merkle tree levels, leaf index i
Output: Ordered list of (sibling_hash, side) pairs

path = []
idx = i
For level in 0..height-1:
  sibling = idx XOR 1
  If sibling < |levels[level]|:
    side  = 'RIGHT' if idx is even, 'LEFT' if idx is odd
    Append (levels[level][sibling], side) to path
  // If sibling out of range: promoted node — no sibling to include
  idx = idx >> 1
Return path
```

**Time:** O(log n) · **Space:** O(log n)

### 3. VERIFY-PROOF(block, proof, expectedRoot)

```
Input:  raw block bytes, proof steps, expected root hex
Output: {valid: bool, computedRoot}

h = H(0x00 || block)
For each (sibling, side) in proof:
  If side == 'RIGHT': h = H(0x01 || h || sibling)
  If side == 'LEFT':  h = H(0x01 || sibling || h)
Return h == expectedRoot
```

**Time:** O(log n) · **Space:** O(1)

### 4. LOCATE-TAMPER(referenceTree, currentTree) — Recursive

```
Input:  two trees with identical block count n
Output: set of modified leaf indices

function recurse(level, index):
  If refTree[level][index] == curTree[level][index]: return   // prune
  If level == 0: record index as modified; return
  recurse(level-1, leftChild(index))
  recurse(level-1, rightChild(index))

recurse(rootLevel, 0)
```

**Time:** O(k log n) for k modified blocks · **Space:** O(log n) recursion depth

### 5. UPDATE-BLOCK(tree, blocks, i, newBytes) — O(log n)

```
Input:  existing tree, block index i, new block bytes
Output: updated tree (immutable copy of old tree)

1. newLeaf = H(0x00 || newBytes)
   Update levels[0][i]
2. idx = i
   For level in 0..height-1:
     sibling = idx XOR 1
     If sibling < |levels[level]|:
       Recompute levels[level+1][idx>>1] = H(0x01 || left || right)
     Else:
       levels[level+1][idx>>1] = levels[level][idx]  // promote
     idx = idx >> 1
```

**Time:** O(log n) · **Space:** O(1) extra beyond the updated path copies

---

## JavaScript Module Reference

### `crypto.js`

| Export | Description |
|--------|-------------|
| `sha256(data)` | Raw SHA-256 via `crypto.subtle.digest`. Returns `Promise<Uint8Array>`. |
| `hashLeaf(blockBytes)` | H(0x00 \|\| block). Domain-separated leaf hash. |
| `hashInternal(left, right)` | H(0x01 \|\| left32 \|\| right32). Fixed 65-byte input. |
| `bytesToHex(bytes)` | Lowercase hex string from `Uint8Array`. |
| `hexToBytes(hex)` | `Uint8Array` from hex string. Throws on invalid input. |
| `utf8ToBytes(text)` | `TextEncoder` UTF-8 encoding. |
| `isValidSha256Hex(hex)` | Returns `true` for 64-character hex strings. |
| `concatBytes(...arrays)` | Single contiguous `Uint8Array` from multiple arrays. |
| `truncateHash(hex)` | `first8...last6` compact display format. |

### `chunker.js`

| Export | Description |
|--------|-------------|
| `chunkBytes(bytes, blockSize)` | Splits a `Uint8Array` into fixed-size blocks. Zero-copies each chunk via `slice`. Returns `{ blocks, totalBlocks, fullBlocks, finalBlockSize, ... }`. |
| `validateBlockSize(n)` | Throws if `n` is not an integer in `[1, 16 MiB]`. |
| `readFileAsBytes(file)` | Reads a browser `File` / `Blob` as `Uint8Array` via `arrayBuffer()`. |
| `VALID_BLOCK_SIZES` | Frozen array `[256, 512, 1024, 2048, 4096]` (presets shown in UI). |
| `DEFAULT_BLOCK_SIZE` | `1024` bytes. |

### `merkle-tree.js`

| Export | Description |
|--------|-------------|
| `buildMerkleTree(blocks, options)` | Async. Returns the full tree object with `levels`, `hexLevels`, `nodeMeta`, `rootHex`, `height`, `hashOpsCount`, `promotedCount`, etc. Accepts `batchSize` and `onProgress` callback. |
| `updateBlockInTree(tree, blocks, index, newBytes)` | Async. O(log n) in-place path recomputation. Returns `{ tree, updatedRoot, updatedPath, hashesRecomputed, preservedNodesCount, ... }`. Original tree object is not mutated. |

### `proof-generator.js`

| Export | Description |
|--------|-------------|
| `generateMerkleProof(tree, blockIndex)` | Synchronous. Returns `{ proofSteps, actualProofLength, pathNodes, ... }`. Throws `RangeError` for out-of-bounds index. |
| `serializeProofToJson(proof, metadata)` | Returns a plain JSON-serializable object with schema version, step list, and security notice. |

### `proof-verifier.js`

| Export | Description |
|--------|-------------|
| `verifyMerkleProof(blockBytes, proofSteps, expectedRootHex)` | Async. Returns `{ valid, status, computedRootHex, steps, hashOpsCount }`. |
| `validateImportedProofJson(rawData)` | Validates schema of an imported JSON proof. Returns `{ validSchema, normalized }` or `{ validSchema: false, error }`. Accepts `merkleRoot`, `expectedRoot`, `root`, `proofSteps`, or `proof` field names. |

### `integrity-checker.js`

| Export | Description |
|--------|-------------|
| `compareTrees(refTree, curTree, refBlocks, curBlocks)` | Returns `{ intact, status, algorithmUsed, modifiedBlocks, addedBlocks, removedBlocks, comparisonsCount, prunedSubtrees, tamperedNodeKeys, matchedNodeKeys }`. Three code paths: `identical-roots` (O(1)), `recursive-locate-tamper`, and `structural-block-diff`. |
| `nodeKey(level, index)` | Returns `"level:index"` string used for SVG highlighting. |

---

## C++17 CLI Companion

See [`../cpp/README.md`](../cpp/README.md) for full build and usage instructions.

**Quick build:**
```bash
g++ -std=c++17 -O2 -Wall -Wextra -Werror \
  sha256.cpp merkle_tree.cpp proof.cpp integrity_checker.cpp main.cpp \
  -o merkleguard_cli
```

**Key design constraints:**
- No `std::vector` — all arrays use raw `new[]` / `delete[]`
- No external cryptography libraries — SHA-256 is a self-contained FIPS 180-4 implementation
- No `template` definitions
- Full cross-language parity with the JavaScript Web Crypto engine (`--parity <blockSize>` mode)

---

## Running the Application

The application is a pure static HTML/CSS/JS site. Open `index.html` over a local HTTP server (required for Web Crypto in some browsers):

```bash
# Python 3
python -m http.server 8080
# then open http://localhost:8080

# Node.js (npx)
npx serve .
```

> Web Crypto (`crypto.subtle`) requires a secure context — HTTPS, `localhost`, or `127.0.0.1`. Opening `index.html` directly via `file://` will fail in Chromium-based browsers.

---

## Running the Test Suite

Requires Node.js 20+:

```bash
node tests/run-all.mjs
```

This runs all 6 JavaScript unit test suites (22 tests total) and, if the C++ binary is present at `cpp/merkleguard_cli`, performs cross-language parity checks comparing JS Web Crypto SHA-256 roots, leaf hashes, and proof steps against the compiled C++ binary across 6 test cases.

Expected output format:
```
=== SHA-256 & Domain Separation ===
  [PASS] SHA-256 empty input matches NIST vector
  [PASS] ...

=== Cross-Language Parity (JavaScript Web Crypto vs C++17 CLI) ===
  [PASS] Single block ("Hello MerkleGuard", 1024 B) -> root=a1b2c3d4...

=============================================
TOTAL RESULTS: 28 passed, 0 failed
=============================================
```

---

## Complexity Analysis Summary

| Operation | Time | Space | Note |
|-----------|------|-------|------|
| Chunk input | O(N) | O(n) | N = total bytes, n = block count |
| Build Merkle Tree | Θ(n) | Θ(n) | Leaf hashing dominates |
| Generate Proof | O(log n) | O(log n) | At most ⌈log₂ n⌉ sibling hashes |
| Verify Proof | O(log n) | O(1) | At most ⌈log₂ n⌉ + 1 SHA-256 calls |
| Locate Tamper (k mods) | O(k log n) | O(log n) | O(1) root check if intact |
| Update Block | O(log n) | O(1) | Only the ancestor path is recomputed |

---

## Security Design Decisions

**Domain separation (RFC 6962 style)**  
Leaf nodes are hashed as `H(0x00 || block)` and internal nodes as `H(0x01 || left || right)`. This prevents second-preimage attacks where a crafted internal node could be presented as a leaf.

**Unchanged odd-node promotion (no duplication)**  
When a tree level has an odd number of nodes, the final unpaired node is promoted to the next level *unchanged*, not duplicated and hashed with itself. Duplication is a known weakness (identical sibling attack). This matches RFC 6962 §2.1.

**Raw binary concatenation**  
Internal node hashing always concatenates raw 32-byte digests (65 bytes total: 1-byte prefix + 32 + 32). It never concatenates 64-character hex strings, which would produce a completely different and much weaker digest.

**Client-side only — no network requests**  
All hashing, tree building, proof generation, and verification runs locally in the browser. No data is transmitted to any server.

**Merkle root authenticity is out of scope**  
The application notes explicitly that a JSON export of a Merkle root does not authenticate the root's origin. Digital signatures and PKI are out of scope for this project.
