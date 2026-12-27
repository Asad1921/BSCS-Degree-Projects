#include "sha256.h"
#include "merkle_tree.h"
#include "proof.h"
#include "integrity_checker.h"

#include <cctype>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <string>

using namespace merkleguard;

namespace {

bool readFileBytes(const char* path, uint8_t*& outBuf, size_t& outLen) {
    outBuf = nullptr;
    outLen = 0;
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    if (!file.is_open()) {
        return false;
    }
    std::streamsize size = file.tellg();
    if (size < 0) {
        return false;
    }
    file.seekg(0, std::ios::beg);
    outLen = static_cast<size_t>(size);
    if (outLen > 0) {
        outBuf = new uint8_t[outLen];
        if (!file.read(reinterpret_cast<char*>(outBuf), size)) {
            delete[] outBuf;
            outBuf = nullptr;
            outLen = 0;
            return false;
        }
    }
    return true;
}

bool parseSizeT(const std::string& s, size_t& outVal) {
    if (s.empty()) return false;
    for (size_t i = 0; i < s.size(); ++i) {
        if (!std::isdigit(static_cast<unsigned char>(s[i]))) {
            return false;
        }
    }
    char* endPtr = nullptr;
    unsigned long long v = std::strtoull(s.c_str(), &endPtr, 10);
    if (endPtr == s.c_str() || *endPtr != '\0') return false;
    outVal = static_cast<size_t>(v);
    return true;
}

bool validateBlockSizeInput(size_t bs) {
    return bs >= 1 && bs <= 16u * 1024u * 1024u;
}

int runSelfTests() {
    int passed = 0;
    int failed = 0;

    auto checkHex = [&](const char* label, const uint8_t* data, size_t len, const char* expected) {
        uint8_t digest[SHA256_DIGEST_SIZE];
        char actual[SHA256_HEX_LENGTH + 1];
        sha256Compute(data, len, digest);
        digestToHex(digest, actual);
        if (std::strcmp(actual, expected) == 0) {
            std::cout << "[PASS] " << label << "\n";
            passed++;
        } else {
            std::cout << "[FAIL] " << label << "\n  expected: " << expected << "\n  actual:   " << actual << "\n";
            failed++;
        }
    };

    // 1. FIPS 180-4 SHA-256 test vectors
    checkHex("SHA-256 empty string", reinterpret_cast<const uint8_t*>(""), 0,
             "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    checkHex("SHA-256 \"abc\"", reinterpret_cast<const uint8_t*>("abc"), 3,
             "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const char* vecLong = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
    checkHex("SHA-256 448-bit vector", reinterpret_cast<const uint8_t*>(vecLong), std::strlen(vecLong),
             "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");

    // 2. Odd-node promotion rule (3 blocks -> 2 levels above leaves, promoted node unchanged)
    {
        const char* sample = "AAABBBCCC";
        BlockList list;
        list.chunkFromBytes(reinterpret_cast<const uint8_t*>(sample), 9, 3);
        MerkleTree tree;
        tree.build(list);
        const TreeLevel* lvl0 = tree.getLevel(0);
        const TreeLevel* lvl1 = tree.getLevel(1);
        bool ok = (tree.getBlockCount() == 3) &&
                  (tree.getLevelCount() == 3) &&
                  (lvl1->count == 2) &&
                  (lvl1->meta[1].promoted) &&
                  digestsEqual(lvl1->hashes[1].bytes, lvl0->hashes[2].bytes);
        if (ok) {
            std::cout << "[PASS] 3-block unchanged odd-node promotion\n";
            passed++;
        } else {
            std::cout << "[FAIL] 3-block unchanged odd-node promotion\n";
            failed++;
        }

        // Proof for block 2 (promoted at level 0) must have only 1 sibling (at level 1)
        MerkleProof proof;
        generateMerkleProof(tree, 2, proof);
        HashDigest expectedRoot;
        tree.getRoot(expectedRoot);
        HashDigest computed;
        const DataBlock* blk2 = list.getBlock(2);
        bool verified = verifyMerkleProof(blk2->data, blk2->length, proof, expectedRoot, computed);
        if (proof.getStepCount() == 1 && verified) {
            std::cout << "[PASS] Proof generation & verification on odd promoted leaf\n";
            passed++;
        } else {
            std::cout << "[FAIL] Proof generation & verification on odd promoted leaf\n";
            failed++;
        }
    }

    // 3. Single-block update vs full rebuild parity (5 blocks)
    {
        const char* msg = "00001111222233334444";
        BlockList list;
        list.chunkFromBytes(reinterpret_cast<const uint8_t*>(msg), 20, 4);
        MerkleTree tree;
        tree.build(list);

        MerkleTree refCopy;
        refCopy.cloneFrom(tree);
        BlockList refBlocks;
        refBlocks.cloneFrom(list);

        HashDigest pb, nb, pr, nr;
        size_t recomputed = 0;
        const char* patch = "XXXX";
        tree.updateBlock(list, 3, reinterpret_cast<const uint8_t*>(patch), 4, pb, nb, pr, nr, recomputed);

        MerkleTree rebuilt;
        rebuilt.build(list);
        HashDigest rebuiltRoot;
        rebuilt.getRoot(rebuiltRoot);

        TamperReport rep;
        detectTampering(refCopy, tree, refBlocks, list, rep);

        bool ok = digestsEqual(nr.bytes, rebuiltRoot.bytes) &&
                  !rep.intact &&
                  rep.getModificationCount() == 1 &&
                  rep.getEntry(0)->blockIndex == 3;
        if (ok) {
            std::cout << "[PASS] O(log n) single-block update matches full rebuild & tamper localization\n";
            passed++;
        } else {
            std::cout << "[FAIL] O(log n) single-block update or tamper localization mismatch\n";
            failed++;
        }
    }

    // 4. Empty input handling (0 bytes -> 0 blocks)
    {
        BlockList emptyList;
        emptyList.chunkFromBytes(nullptr, 0, 1024);
        MerkleTree emptyTree;
        emptyTree.build(emptyList);
        if (emptyTree.isEmpty() && emptyTree.getBlockCount() == 0) {
            std::cout << "[PASS] Empty input produces 0-block empty tree consistently\n";
            passed++;
        } else {
            std::cout << "[FAIL] Empty input handling\n";
            failed++;
        }
    }

    std::cout << "\nC++ Self-Test Summary: " << passed << " passed, " << failed << " failed.\n";
    return failed == 0 ? 0 : 1;
}

int runParityCli(size_t blockSize) {
    if (!validateBlockSizeInput(blockSize)) {
        std::cerr << "Invalid block size\n";
        return 1;
    }
    // Read all raw bytes from stdin using a manually grown dynamic buffer
    size_t cap = 4096;
    size_t len = 0;
    uint8_t* buf = new uint8_t[cap];
    char ch;
    while (std::cin.get(ch)) {
        if (len == cap) {
            size_t nextCap = cap * 2;
            uint8_t* nextBuf = new uint8_t[nextCap];
            std::memcpy(nextBuf, buf, len);
            delete[] buf;
            buf = nextBuf;
            cap = nextCap;
        }
        buf[len++] = static_cast<uint8_t>(ch);
    }

    BlockList list;
    list.chunkFromBytes(buf, len, blockSize);
    delete[] buf;

    MerkleTree tree;
    tree.build(list);

    char rootHex[SHA256_HEX_LENGTH + 1];
    tree.getRootHex(rootHex);

    std::cout << "blockCount=" << tree.getBlockCount() << "\n";
    std::cout << "height=" << tree.getHeight() << "\n";
    std::cout << "root=" << (tree.isEmpty() ? "null" : rootHex) << "\n";

    if (!tree.isEmpty()) {
        const TreeLevel* leaves = tree.getLevel(0);
        for (size_t i = 0; i < leaves->count; ++i) {
            char h[SHA256_HEX_LENGTH + 1];
            digestToHex(leaves->hashes[i].bytes, h);
            std::cout << "leaf[" << i << "]=" << h << "\n";
        }
        MerkleProof proof;
        generateMerkleProof(tree, 0, proof);
        std::cout << "proof0Len=" << proof.getStepCount() << "\n";
        for (size_t i = 0; i < proof.getStepCount(); ++i) {
            const ProofStep* st = proof.getStep(i);
            char sh[SHA256_HEX_LENGTH + 1];
            digestToHex(st->siblingHash.bytes, sh);
            std::cout << "proof0[" << i << "]=" << (st->side == SIDE_LEFT ? "LEFT" : "RIGHT") << ":" << sh << "\n";
        }
    }
    return 0;
}

void printMenu() {
    std::cout << "\n=============================================\n"
              << "   MerkleGuard C++17 Core CLI (CSC-232)\n"
              << "   Namal University Mianwali | Group AoA-Fall-7\n"
              << "=============================================\n"
              << "1. Enter text\n"
              << "2. Load a file\n"
              << "3. Build Merkle Tree\n"
              << "4. Display Merkle Root\n"
              << "5. Generate Proof\n"
              << "6. Verify Proof\n"
              << "7. Update Block\n"
              << "8. Detect Tampering\n"
              << "9. Display Tree Information\n"
              << "10. Exit\n"
              << "Select option (1-10): ";
}

} // anonymous namespace

int main(int argc, char** argv) {
    if (argc >= 2 && std::strcmp(argv[1], "--self-test") == 0) {
        return runSelfTests();
    }
    if (argc >= 3 && std::strcmp(argv[1], "--parity") == 0) {
        size_t bs = 1024;
        if (!parseSizeT(argv[2], bs)) {
            std::cerr << "Invalid parity block size.\n";
            return 1;
        }
        return runParityCli(bs);
    }

    uint8_t* rawInput = nullptr;
    size_t rawInputLen = 0;
    size_t blockSize = 1024;

    BlockList activeBlocks;
    MerkleTree activeTree;

    BlockList referenceBlocks;
    MerkleTree referenceTree;
    bool hasReference = false;

    MerkleProof lastProof;
    bool hasProof = false;

    std::string line;
    while (true) {
        printMenu();
        if (!std::getline(std::cin, line)) {
            break;
        }
        size_t choice = 0;
        if (!parseSizeT(line, choice) || choice < 1 || choice > 10) {
            std::cout << "Invalid selection. Enter a number from 1 to 10.\n";
            continue;
        }

        if (choice == 1) {
            std::cout << "Enter text (single line): ";
            std::string txt;
            std::getline(std::cin, txt);
            delete[] rawInput;
            rawInputLen = txt.size();
            rawInput = (rawInputLen > 0) ? new uint8_t[rawInputLen] : nullptr;
            if (rawInputLen > 0) {
                std::memcpy(rawInput, txt.data(), rawInputLen);
            }
            std::cout << "Stored " << rawInputLen << " UTF-8/ASCII bytes in buffer.\n";
        } else if (choice == 2) {
            std::cout << "Enter file path: ";
            std::string path;
            std::getline(std::cin, path);
            uint8_t* fileBuf = nullptr;
            size_t fileLen = 0;
            if (!readFileBytes(path.c_str(), fileBuf, fileLen)) {
                std::cout << "Error: Could not open or read file \"" << path << "\".\n";
            } else {
                delete[] rawInput;
                rawInput = fileBuf;
                rawInputLen = fileLen;
                std::cout << "Loaded " << rawInputLen << " raw bytes from \"" << path << "\".\n";
            }
        } else if (choice == 3) {
            std::cout << "Enter block size in bytes (default 1024): ";
            std::string bsStr;
            std::getline(std::cin, bsStr);
            if (!bsStr.empty()) {
                size_t parsedBs = 0;
                if (!parseSizeT(bsStr, parsedBs) || !validateBlockSizeInput(parsedBs)) {
                    std::cout << "Invalid block size. Must be 1 .. 16777216 bytes.\n";
                    continue;
                }
                blockSize = parsedBs;
            }
            activeBlocks.chunkFromBytes(rawInput, rawInputLen, blockSize);
            activeTree.build(activeBlocks);
            hasProof = false;

            std::cout << "Store as Reference Tree for tamper detection? (y/n): ";
            std::string saveRef;
            std::getline(std::cin, saveRef);
            if (!saveRef.empty() && (saveRef[0] == 'y' || saveRef[0] == 'Y')) {
                referenceBlocks.cloneFrom(activeBlocks);
                referenceTree.cloneFrom(activeTree);
                hasReference = true;
                std::cout << "Reference baseline saved.\n";
            }

            char rootHex[SHA256_HEX_LENGTH + 1];
            if (activeTree.getRootHex(rootHex)) {
                std::cout << "Built Merkle Tree: " << activeTree.getBlockCount()
                          << " block(s), height " << activeTree.getHeight()
                          << ", root = " << rootHex << "\n";
            } else {
                std::cout << "Built Empty Tree (0 bytes -> 0 blocks).\n";
            }
        } else if (choice == 4) {
            char rootHex[SHA256_HEX_LENGTH + 1];
            if (activeTree.getRootHex(rootHex)) {
                std::cout << "Current Merkle Root: " << rootHex << "\n";
            } else {
                std::cout << "No active non-empty Merkle Tree built yet.\n";
            }
        } else if (choice == 5) {
            if (activeTree.isEmpty()) {
                std::cout << "Build a non-empty Merkle Tree first (option 3).\n";
                continue;
            }
            std::cout << "Enter block index (0 .. " << (activeTree.getBlockCount() - 1) << "): ";
            std::string idxStr;
            std::getline(std::cin, idxStr);
            size_t idx = 0;
            if (!parseSizeT(idxStr, idx) || idx >= activeTree.getBlockCount()) {
                std::cout << "Invalid block index.\n";
                continue;
            }
            if (!generateMerkleProof(activeTree, idx, lastProof)) {
                std::cout << "Failed to generate proof.\n";
                continue;
            }
            hasProof = true;
            std::cout << "Generated proof for Block #" << idx
                      << " (" << lastProof.getStepCount() << " sibling hash(es)):\n";
            for (size_t i = 0; i < lastProof.getStepCount(); ++i) {
                const ProofStep* st = lastProof.getStep(i);
                char hex[SHA256_HEX_LENGTH + 1];
                digestToHex(st->siblingHash.bytes, hex);
                std::cout << "  Step " << (i + 1)
                          << " [Level " << st->level << ", "
                          << (st->side == SIDE_LEFT ? "LEFT" : "RIGHT")
                          << "] sibling=" << hex << "\n";
            }
        } else if (choice == 6) {
            if (!hasProof) {
                std::cout << "Generate a proof first (option 5).\n";
                continue;
            }
            std::cout << "Verify using (1) block from active dataset or (2) custom text? ";
            std::string modeStr;
            std::getline(std::cin, modeStr);

            HashDigest expectedRoot;
            lastProof.getExpectedRoot(expectedRoot);
            HashDigest computedRoot;
            bool valid = false;

            if (modeStr == "2") {
                std::cout << "Enter candidate block text: ";
                std::string cand;
                std::getline(std::cin, cand);
                valid = verifyMerkleProof(
                    reinterpret_cast<const uint8_t*>(cand.data()),
                    cand.size(),
                    lastProof,
                    expectedRoot,
                    computedRoot
                );
            } else {
                size_t idx = lastProof.getBlockIndex();
                const DataBlock* blk = activeBlocks.getBlock(idx);
                if (blk == nullptr) {
                    std::cout << "Block #" << idx << " not found in active dataset.\n";
                    continue;
                }
                valid = verifyMerkleProof(
                    blk->data, blk->length, lastProof, expectedRoot, computedRoot
                );
            }

            char compHex[SHA256_HEX_LENGTH + 1];
            char expHex[SHA256_HEX_LENGTH + 1];
            digestToHex(computedRoot.bytes, compHex);
            digestToHex(expectedRoot.bytes, expHex);
            std::cout << (valid ? "PROOF VALID" : "PROOF INVALID") << "\n"
                      << "  Computed Root: " << compHex << "\n"
                      << "  Expected Root: " << expHex << "\n";
        } else if (choice == 7) {
            if (activeTree.isEmpty()) {
                std::cout << "Build a non-empty Merkle Tree first (option 3).\n";
                continue;
            }
            std::cout << "Enter block index to update (0 .. " << (activeTree.getBlockCount() - 1) << "): ";
            std::string idxStr;
            std::getline(std::cin, idxStr);
            size_t idx = 0;
            if (!parseSizeT(idxStr, idx) || idx >= activeTree.getBlockCount()) {
                std::cout << "Invalid block index.\n";
                continue;
            }
            std::cout << "Enter replacement text for Block #" << idx << ": ";
            std::string newTxt;
            std::getline(std::cin, newTxt);

            HashDigest prevBlk, newBlk, prevRoot, newRoot;
            size_t recomputed = 0;
            activeTree.updateBlock(
                activeBlocks,
                idx,
                reinterpret_cast<const uint8_t*>(newTxt.data()),
                newTxt.size(),
                prevBlk,
                newBlk,
                prevRoot,
                newRoot,
                recomputed
            );

            char pbHex[SHA256_HEX_LENGTH + 1], nbHex[SHA256_HEX_LENGTH + 1];
            char prHex[SHA256_HEX_LENGTH + 1], nrHex[SHA256_HEX_LENGTH + 1];
            digestToHex(prevBlk.bytes, pbHex);
            digestToHex(newBlk.bytes, nbHex);
            digestToHex(prevRoot.bytes, prHex);
            digestToHex(newRoot.bytes, nrHex);
            std::cout << "Block #" << idx << " updated in O(log n) (" << recomputed << " hashes recomputed):\n"
                      << "  Previous Block Hash: " << pbHex << "\n"
                      << "  Updated Block Hash:  " << nbHex << "\n"
                      << "  Previous Root:       " << prHex << "\n"
                      << "  Updated Root:        " << nrHex << "\n";
        } else if (choice == 8) {
            if (!hasReference) {
                std::cout << "No Reference Tree stored. Build a tree and save it as reference first (option 3).\n";
                continue;
            }
            if (activeTree.isEmpty() && !referenceTree.isEmpty()) {
                std::cout << "Active tree is empty; build or update active tree first.\n";
                continue;
            }
            TamperReport report;
            detectTampering(referenceTree, activeTree, referenceBlocks, activeBlocks, report);
            if (report.intact) {
                std::cout << "DATA INTEGRITY VERIFIED\n"
                          << "The reference and current trees have identical Merkle roots.\n";
            } else {
                std::cout << "DATA INTEGRITY COMPROMISED\n"
                          << "Method: " << (report.usedRecursiveLocalization ? "Recursive LOCATE-TAMPER" : "Structural Diff") << "\n"
                          << "Node comparisons: " << report.comparisonsCount
                          << " | Subtrees pruned: " << report.prunedSubtrees << "\n"
                          << "Modifications detected: " << report.getModificationCount() << "\n";
                for (size_t i = 0; i < report.getModificationCount(); ++i) {
                    const TamperedBlockInfo* e = report.getEntry(i);
                    const char* stStr = (e->status == DIFF_MODIFIED) ? "MODIFIED"
                                      : (e->status == DIFF_ADDED) ? "ADDED" : "REMOVED";
                    std::cout << "  - Block #" << e->blockIndex << " [" << stStr << "]\n";
                }
            }
        } else if (choice == 9) {
            if (activeTree.isEmpty()) {
                std::cout << "Tree is currently empty (0 blocks).\n";
                continue;
            }
            char rootHex[SHA256_HEX_LENGTH + 1];
            activeTree.getRootHex(rootHex);
            std::cout << "Tree Information:\n"
                      << "  Total Bytes:     " << activeBlocks.getTotalBytes() << "\n"
                      << "  Block Size:      " << activeBlocks.getBlockSize() << " B\n"
                      << "  Total Blocks:    " << activeTree.getBlockCount() << "\n"
                      << "  Levels:          " << activeTree.getLevelCount()
                      << " (Height = " << activeTree.getHeight() << ")\n"
                      << "  Total Nodes:     " << activeTree.getTotalNodes() << "\n"
                      << "  Hash Operations: " << activeTree.getHashOpsCount() << "\n"
                      << "  Promoted Nodes:  " << activeTree.getPromotedCount() << "\n"
                      << "  Merkle Root:     " << rootHex << "\n";
            for (size_t l = 0; l < activeTree.getLevelCount(); ++l) {
                const TreeLevel* lvl = activeTree.getLevel(l);
                std::cout << "    Level " << l << ": " << lvl->count << " node(s)\n";
            }
        } else if (choice == 10) {
            std::cout << "Exiting MerkleGuard C++ CLI.\n";
            break;
        }
    }

    delete[] rawInput;
    return 0;
}
