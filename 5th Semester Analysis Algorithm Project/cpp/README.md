# MerkleGuard C++17 Core Implementation

This directory contains the supplementary, standalone **C++17** command-line implementation of the MerkleGuard core algorithms for **Analysis of Algorithms (CSC-232)** at **Namal University Mianwali** (Group **AoA-Fall-7**).

> **Note on Scope:** The primary approved deliverable of MerkleGuard is the client-side browser application (`../index.html` and `../assets/js/`). This C++17 implementation is an independent educational companion demonstrating the exact same algorithms, domain separation (`0x00` / `0x01`), unchanged odd-node promotion, and complexity bounds using manual memory management.

---

## Design Constraints Satisfied

- **Standard C++17** (`-std=c++17`)
- **Self-contained FIPS 180-4 SHA-256** (`sha256.h` / `sha256.cpp`) with zero external cryptography dependencies (no OpenSSL)
- **No `std::vector`**
- **No `template` definitions**
- **Manual dynamic memory management** (`new[]` / `delete[]`) with explicit destructors and copy guards
- **Cross-language parity** with the JavaScript Web Crypto engine

---

## Files

| File | Responsibility |
|---|---|
| `sha256.h`, `sha256.cpp` | FIPS 180-4 SHA-256, `0x00` leaf hashing, `0x01` raw 32-byte internal node hashing, hex conversion |
| `merkle_tree.h`, `merkle_tree.cpp` | `BlockList` chunking, `MerkleTree` construction with odd-node promotion, `O(log n)` single-block update |
| `proof.h`, `proof.cpp` | `MerkleProof` generation (`sibling = idx XOR 1`) and independent step verification |
| `integrity_checker.h`, `integrity_checker.cpp` | Root comparison, recursive top-down `LOCATE-TAMPER` (`O(k log n)`), and structural diff for block count changes |
| `main.cpp` | Interactive 10-option console menu, `--self-test` suite, and `--parity <blockSize>` verification mode |

---

## Compilation Instructions (GCC / G++)

From inside `MerkleGuard/cpp/`:

```bash
g++ -std=c++17 -O2 -Wall -Wextra -Werror \
  sha256.cpp merkle_tree.cpp proof.cpp integrity_checker.cpp main.cpp \
  -o merkleguard_cli
```

---

## Running

### Interactive Menu Mode
```bash
./merkleguard_cli
```

Menu options:
1. Enter text
2. Load a file
3. Build Merkle Tree
4. Display Merkle Root
5. Generate Proof
6. Verify Proof
7. Update Block
8. Detect Tampering
9. Display Tree Information
10. Exit

### Automated C++ Self-Test Suite
```bash
./merkleguard_cli --self-test
```

### Cross-Language Parity Inspection
Reads raw bytes from `stdin` and outputs block count, height, Merkle root, leaf hashes, and block-0 proof:
```bash
printf "Hello MerkleGuard" | ./merkleguard_cli --parity 8
```
