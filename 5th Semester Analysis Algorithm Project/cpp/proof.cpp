#include "proof.h"
#include <cstring>

namespace merkleguard {

MerkleProof::MerkleProof()
    : steps_(nullptr), stepCount_(0), capacity_(0), blockIndex_(0), hasRoot_(false) {
    std::memset(&expectedRoot_, 0, sizeof(expectedRoot_));
}

MerkleProof::~MerkleProof() {
    clear();
}

void MerkleProof::clear() {
    delete[] steps_;
    steps_ = nullptr;
    stepCount_ = 0;
    capacity_ = 0;
    blockIndex_ = 0;
    hasRoot_ = false;
    std::memset(&expectedRoot_, 0, sizeof(expectedRoot_));
}

bool MerkleProof::allocate(size_t capacity) {
    clear();
    if (capacity == 0) {
        return true;
    }
    steps_ = new ProofStep[capacity];
    capacity_ = capacity;
    return true;
}

bool MerkleProof::addStep(
    size_t level,
    size_t siblingIndex,
    SiblingSide side,
    const HashDigest& siblingHash
) {
    if (stepCount_ >= capacity_ || steps_ == nullptr) {
        return false;
    }
    steps_[stepCount_].level = level;
    steps_[stepCount_].siblingIndex = siblingIndex;
    steps_[stepCount_].side = side;
    std::memcpy(steps_[stepCount_].siblingHash.bytes, siblingHash.bytes, SHA256_DIGEST_SIZE);
    stepCount_++;
    return true;
}

bool MerkleProof::getExpectedRoot(HashDigest& outRoot) const {
    if (!hasRoot_) return false;
    std::memcpy(outRoot.bytes, expectedRoot_.bytes, SHA256_DIGEST_SIZE);
    return true;
}

const ProofStep* MerkleProof::getStep(size_t i) const {
    if (i >= stepCount_ || steps_ == nullptr) {
        return nullptr;
    }
    return &steps_[i];
}

bool generateMerkleProof(const MerkleTree& tree, size_t blockIndex, MerkleProof& outProof) {
    outProof.clear();

    if (tree.isEmpty() || blockIndex >= tree.getBlockCount()) {
        return false;
    }

    const size_t levelCount = tree.getLevelCount();
    const size_t maxSteps = (levelCount > 0) ? (levelCount - 1) : 0;
    outProof.allocate(maxSteps);
    outProof.setBlockIndex(blockIndex);

    HashDigest root;
    if (!tree.getRoot(root)) {
        return false;
    }
    outProof.setExpectedRoot(root);

    size_t currentIndex = blockIndex;
    for (size_t lvl = 0; lvl + 1 < levelCount; ++lvl) {
        const TreeLevel* level = tree.getLevel(lvl);
        if (level == nullptr) return false;

        const size_t siblingIndex = currentIndex ^ 1u;
        if (siblingIndex < level->count) {
            const SiblingSide side = (currentIndex % 2 == 0) ? SIDE_RIGHT : SIDE_LEFT;
            outProof.addStep(lvl, siblingIndex, side, level->hashes[siblingIndex]);
        }
        // If siblingIndex >= level->count, node was promoted unchanged -> omit fake sibling.
        currentIndex = currentIndex / 2;
    }

    return true;
}

bool verifyMerkleProof(
    const uint8_t* blockData,
    size_t blockLen,
    const MerkleProof& proof,
    const HashDigest& expectedRoot,
    HashDigest& outComputedRoot
) {
    // Step 1: Compute leaf hash H(0x00 || blockData)
    HashDigest current;
    sha256HashLeaf(blockData, blockLen, current.bytes);

    // Step 2: Process sibling hashes upward
    const size_t stepCount = proof.getStepCount();
    for (size_t i = 0; i < stepCount; ++i) {
        const ProofStep* step = proof.getStep(i);
        if (step == nullptr) return false;

        HashDigest nextHash;
        if (step->side == SIDE_RIGHT) {
            sha256HashInternal(current.bytes, step->siblingHash.bytes, nextHash.bytes);
        } else {
            sha256HashInternal(step->siblingHash.bytes, current.bytes, nextHash.bytes);
        }
        current = nextHash;
    }

    outComputedRoot = current;
    return digestsEqual(current.bytes, expectedRoot.bytes);
}

} // namespace merkleguard
