#ifndef MERKLEGUARD_PROOF_H
#define MERKLEGUARD_PROOF_H

#include "merkle_tree.h"
#include <cstddef>

namespace merkleguard {

enum SiblingSide {
    SIDE_LEFT = 0,
    SIDE_RIGHT = 1
};

struct ProofStep {
    size_t level;
    size_t siblingIndex;
    SiblingSide side;
    HashDigest siblingHash;
};

/**
 * Manually managed array of Merkle proof steps (at most ceil(log2(n)) entries).
 */
class MerkleProof {
public:
    MerkleProof();
    ~MerkleProof();

    MerkleProof(const MerkleProof&) = delete;
    MerkleProof& operator=(const MerkleProof&) = delete;

    void clear();
    bool allocate(size_t capacity);
    bool addStep(size_t level, size_t siblingIndex, SiblingSide side, const HashDigest& siblingHash);

    size_t getStepCount() const { return stepCount_; }
    size_t getBlockIndex() const { return blockIndex_; }
    void setBlockIndex(size_t idx) { blockIndex_ = idx; }
    void setExpectedRoot(const HashDigest& root) { expectedRoot_ = root; hasRoot_ = true; }
    bool getExpectedRoot(HashDigest& outRoot) const;
    const ProofStep* getStep(size_t i) const;

private:
    ProofStep* steps_;
    size_t stepCount_;
    size_t capacity_;
    size_t blockIndex_;
    HashDigest expectedRoot_;
    bool hasRoot_;
};

/**
 * GENERATE-PROOF(levels, blockIndex):
 * Collects sibling hashes using siblingIndex = currentIndex XOR 1.
 * Promoted odd nodes (where siblingIndex >= levelCount) are skipped without
 * fabricating a sibling hash.
 *
 * Time Complexity:  O(log n)
 * Space Complexity: O(log n)
 */
bool generateMerkleProof(const MerkleTree& tree, size_t blockIndex, MerkleProof& outProof);

/**
 * VERIFY-PROOF(blockBytes, proof, expectedRoot):
 * Recomputes H(0x00 || block) and iteratively combines siblings via
 * H(0x01 || current || sibling) or H(0x01 || sibling || current).
 *
 * Time Complexity:  O(log n) hash operations
 * Space Complexity: O(1) extra memory
 */
bool verifyMerkleProof(
    const uint8_t* blockData,
    size_t blockLen,
    const MerkleProof& proof,
    const HashDigest& expectedRoot,
    HashDigest& outComputedRoot
);

} // namespace merkleguard

#endif // MERKLEGUARD_PROOF_H
