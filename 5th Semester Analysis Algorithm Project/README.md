# MerkleGuard

**Web-based Merkle Tree Data Integrity Verifier**  
Analysis of Algorithms (CSC-232) · Namal University Mianwali · Group AoA-Fall-7

> Trust Every Block. Verify Every Hash.

---

## What It Does

MerkleGuard implements the full Merkle tree pipeline — input chunking, SHA-256 hashing, tree construction, audit proof generation and verification, tamper localization, and single-block O(log n) updates — running entirely client-side in the browser with no dependencies and no network requests.

A companion C++17 CLI (`cpp/merkleguard_cli`) implements the same algorithms independently and is used for cross-language parity testing.

---

## Quick Start

**Browser app** — open over a local server (Web Crypto requires a secure context):

```bash
python -m http.server 8080
# → open http://localhost:8080
```

**Tests** (Node.js 20+ required):

```bash
node tests/run-all.mjs
```

**C++ companion** — from inside `cpp/`:

```bash
g++ -std=c++17 -O2 -Wall -Wextra -Werror \
  sha256.cpp merkle_tree.cpp proof.cpp integrity_checker.cpp main.cpp \
  -o merkleguard_cli

./merkleguard_cli --self-test
```

---

## Features

| Module | Description |
|--------|-------------|
| Build Merkle Tree | Text, file upload, or sample datasets; configurable block size (256 B – 4 KiB) |
| Tree Explorer | Interactive SVG visualization with pan/zoom and node inspector |
| Integrity Checker | O(1) root match; recursive O(k log n) tamper localization for k modified blocks |
| Proof Generator | RFC 6962-style audit proof (sibling = idx XOR 1) |
| Proof Verifier | Independent verification from raw bytes + JSON import |
| Block Updater | O(log n) single-block update without full rebuild |
| Complexity Analyzer | Big-O derivations and operation counts for the loaded tree |
| Benchmark Lab | In-browser timing suite with SVG chart output |
| Export Center | Merkle root, full tree, integrity report (JSON), benchmark data (CSV) |

---

## Security Design

- **Domain separation** (RFC 6962): leaf = H(`0x00` ‖ block), internal = H(`0x01` ‖ left ‖ right)
- **No odd-node duplication** — unpaired nodes are promoted *unchanged*, not hashed with themselves
- **Raw byte concatenation** — internal hashing always uses 32-byte digests, never hex strings
- **Local-only** — no data leaves the browser

---

## Documentation

Full documentation is in [`docs/README.md`](docs/README.md).  
C++ build and usage instructions are in [`cpp/README.md`](cpp/README.md).
