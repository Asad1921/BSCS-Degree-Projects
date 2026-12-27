#include "merkle_tree.h"
#include <cstring>

namespace merkleguard {

/* ==================== BlockList Implementation ==================== */

BlockList::BlockList()
    : blocks_(nullptr), count_(0), blockSize_(1024), totalBytes_(0) {}

BlockList::~BlockList() {
    clear();
}

void BlockList::clear() {
    if (blocks_ != nullptr) {
        for (size_t i = 0; i < count_; ++i) {
            delete[] blocks_[i].data;
            blocks_[i].data = nullptr;
            blocks_[i].length = 0;
        }
        delete[] blocks_;
        blocks_ = nullptr;
    }
    count_ = 0;
    totalBytes_ = 0;
}

bool BlockList::chunkFromBytes(const uint8_t* input, size_t inputLen, size_t chunkSize) {
    if (chunkSize == 0) {
        return false;
    }
    clear();
    blockSize_ = chunkSize;
    totalBytes_ = inputLen;

    // Consistent empty input rule: 0 bytes -> 0 blocks
    if (inputLen == 0 || input == nullptr) {
        return true;
    }

    count_ = (inputLen + chunkSize - 1) / chunkSize;
    blocks_ = new DataBlock[count_];

    for (size_t i = 0; i < count_; ++i) {
        size_t start = i * chunkSize;
        size_t remaining = inputLen - start;
        size_t len = (remaining < chunkSize) ? remaining : chunkSize;
        blocks_[i].length = len;
        blocks_[i].data = new uint8_t[len];
        std::memcpy(blocks_[i].data, input + start, len);
    }
    return true;
}

bool BlockList::replaceBlock(size_t index, const uint8_t* newData, size_t newLen) {
    if (index >= count_) {
        return false;
    }
    if (newLen > 0 && newData == nullptr) {
        return false;
    }

    size_t oldLen = blocks_[index].length;
    uint8_t* fresh = (newLen > 0) ? new uint8_t[newLen] : nullptr;
    if (newLen > 0) {
        std::memcpy(fresh, newData, newLen);
    }

    delete[] blocks_[index].data;
    blocks_[index].data = fresh;
    blocks_[index].length = newLen;
    totalBytes_ = totalBytes_ - oldLen + newLen;
    return true;
}

bool BlockList::cloneFrom(const BlockList& other) {
    if (this == &other) return true;
    clear();
    blockSize_ = other.blockSize_;
    totalBytes_ = other.totalBytes_;
    count_ = other.count_;

    if (count_ == 0) {
        return true;
    }

    blocks_ = new DataBlock[count_];
    for (size_t i = 0; i < count_; ++i) {
        size_t len = other.blocks_[i].length;
        blocks_[i].length = len;
        blocks_[i].data = (len > 0) ? new uint8_t[len] : nullptr;
        if (len > 0) {
            std::memcpy(blocks_[i].data, other.blocks_[i].data, len);
        }
    }
    return true;
}

const DataBlock* BlockList::getBlock(size_t index) const {
    if (index >= count_ || blocks_ == nullptr) {
        return nullptr;
    }
    return &blocks_[index];
}

/* ==================== MerkleTree Implementation ==================== */

MerkleTree::MerkleTree()
    : levels_(nullptr),
      levelCount_(0),
      blockCount_(0),
      totalNodes_(0),
      hashOpsCount_(0),
      promotedCount_(0),
      isEmpty_(true) {}

MerkleTree::~MerkleTree() {
    clear();
}

void MerkleTree::clear() {
    if (levels_ != nullptr) {
        for (size_t i = 0; i < levelCount_; ++i) {
            delete[] levels_[i].hashes;
            delete[] levels_[i].meta;
            levels_[i].hashes = nullptr;
            levels_[i].meta = nullptr;
            levels_[i].count = 0;
        }
        delete[] levels_;
        levels_ = nullptr;
    }
    levelCount_ = 0;
    blockCount_ = 0;
    totalNodes_ = 0;
    hashOpsCount_ = 0;
    promotedCount_ = 0;
    isEmpty_ = true;
}

bool MerkleTree::build(const BlockList& list) {
    clear();

    const size_t n = list.getCount();
    if (n == 0) {
        isEmpty_ = true;
        return true;
    }

    isEmpty_ = false;
    blockCount_ = n;

    // Precompute exact number of tree levels without std::vector
    size_t computedLevels = 1;
    size_t simCount = n;
    while (simCount > 1) {
        simCount = (simCount + 1) / 2;
        computedLevels++;
    }

    levelCount_ = computedLevels;
    levels_ = new TreeLevel[levelCount_];
    for (size_t l = 0; l < levelCount_; ++l) {
        levels_[l].hashes = nullptr;
        levels_[l].meta = nullptr;
        levels_[l].count = 0;
    }

    // Level 0: Leaf hashing H(0x00 || block[i])
    levels_[0].count = n;
    levels_[0].hashes = new HashDigest[n];
    levels_[0].meta = new TreeNodeMeta[n];

    for (size_t i = 0; i < n; ++i) {
        const DataBlock* blk = list.getBlock(i);
        sha256HashLeaf(blk->data, blk->length, levels_[0].hashes[i].bytes);
        levels_[0].meta[i].promoted = false;
        levels_[0].meta[i].leftChildIndex = 0;
        levels_[0].meta[i].rightChildIndex = 0;
        levels_[0].meta[i].hasRightChild = false;
        hashOpsCount_++;
    }
    totalNodes_ += n;

    // Bottom-up internal levels: pair adjacent nodes, promote odd node unchanged
    for (size_t lvl = 1; lvl < levelCount_; ++lvl) {
        const size_t prevCount = levels_[lvl - 1].count;
        const size_t nextCount = (prevCount + 1) / 2;

        levels_[lvl].count = nextCount;
        levels_[lvl].hashes = new HashDigest[nextCount];
        levels_[lvl].meta = new TreeNodeMeta[nextCount];

        for (size_t i = 0; i < prevCount; i += 2) {
            const size_t outIdx = i / 2;
            if (i + 1 < prevCount) {
                sha256HashInternal(
                    levels_[lvl - 1].hashes[i].bytes,
                    levels_[lvl - 1].hashes[i + 1].bytes,
                    levels_[lvl].hashes[outIdx].bytes
                );
                levels_[lvl].meta[outIdx].promoted = false;
                levels_[lvl].meta[outIdx].leftChildIndex = i;
                levels_[lvl].meta[outIdx].rightChildIndex = i + 1;
                levels_[lvl].meta[outIdx].hasRightChild = true;
                hashOpsCount_++;
            } else {
                // Odd number of nodes: promote final unpaired node unchanged
                std::memcpy(
                    levels_[lvl].hashes[outIdx].bytes,
                    levels_[lvl - 1].hashes[i].bytes,
                    SHA256_DIGEST_SIZE
                );
                levels_[lvl].meta[outIdx].promoted = true;
                levels_[lvl].meta[outIdx].leftChildIndex = i;
                levels_[lvl].meta[outIdx].rightChildIndex = 0;
                levels_[lvl].meta[outIdx].hasRightChild = false;
                promotedCount_++;
            }
        }
        totalNodes_ += nextCount;
    }

    return true;
}

bool MerkleTree::cloneFrom(const MerkleTree& other) {
    if (this == &other) return true;
    clear();

    if (other.isEmpty_) {
        return true;
    }

    isEmpty_ = false;
    blockCount_ = other.blockCount_;
    levelCount_ = other.levelCount_;
    totalNodes_ = other.totalNodes_;
    hashOpsCount_ = other.hashOpsCount_;
    promotedCount_ = other.promotedCount_;

    levels_ = new TreeLevel[levelCount_];
    for (size_t l = 0; l < levelCount_; ++l) {
        size_t cnt = other.levels_[l].count;
        levels_[l].count = cnt;
        levels_[l].hashes = new HashDigest[cnt];
        levels_[l].meta = new TreeNodeMeta[cnt];
        std::memcpy(levels_[l].hashes, other.levels_[l].hashes, cnt * sizeof(HashDigest));
        std::memcpy(levels_[l].meta, other.levels_[l].meta, cnt * sizeof(TreeNodeMeta));
    }
    return true;
}

bool MerkleTree::updateBlock(
    BlockList& list,
    size_t blockIndex,
    const uint8_t* newData,
    size_t newLen,
    HashDigest& outPrevBlockHash,
    HashDigest& outNewBlockHash,
    HashDigest& outPrevRoot,
    HashDigest& outNewRoot,
    size_t& outHashesRecomputed
) {
    if (isEmpty_ || blockIndex >= blockCount_ || blockIndex >= list.getCount()) {
        return false;
    }
    if (newLen > 0 && newData == nullptr) {
        return false;
    }

    std::memcpy(outPrevBlockHash.bytes, levels_[0].hashes[blockIndex].bytes, SHA256_DIGEST_SIZE);
    getRoot(outPrevRoot);

    if (!list.replaceBlock(blockIndex, newData, newLen)) {
        return false;
    }

    // Step 1: Recompute leaf hash H(0x00 || newBlock)
    const DataBlock* updatedBlk = list.getBlock(blockIndex);
    sha256HashLeaf(updatedBlk->data, updatedBlk->length, levels_[0].hashes[blockIndex].bytes);
    std::memcpy(outNewBlockHash.bytes, levels_[0].hashes[blockIndex].bytes, SHA256_DIGEST_SIZE);
    outHashesRecomputed = 1;

    // Step 2: Recompute only the O(log n) ancestor path
    size_t idx = blockIndex;
    for (size_t lvl = 0; lvl + 1 < levelCount_; ++lvl) {
        size_t siblingIdx = idx ^ 1u;
        size_t parentIdx = idx / 2;

        if (siblingIdx < levels_[lvl].count) {
            if (idx % 2 == 0) {
                sha256HashInternal(
                    levels_[lvl].hashes[idx].bytes,
                    levels_[lvl].hashes[siblingIdx].bytes,
                    levels_[lvl + 1].hashes[parentIdx].bytes
                );
            } else {
                sha256HashInternal(
                    levels_[lvl].hashes[siblingIdx].bytes,
                    levels_[lvl].hashes[idx].bytes,
                    levels_[lvl + 1].hashes[parentIdx].bytes
                );
            }
            outHashesRecomputed++;
        } else {
            // Unpaired odd node promoted unchanged (no hash computation)
            std::memcpy(
                levels_[lvl + 1].hashes[parentIdx].bytes,
                levels_[lvl].hashes[idx].bytes,
                SHA256_DIGEST_SIZE
            );
        }

        idx = parentIdx;
    }

    getRoot(outNewRoot);
    return true;
}

const TreeLevel* MerkleTree::getLevel(size_t levelIdx) const {
    if (levelIdx >= levelCount_ || levels_ == nullptr) {
        return nullptr;
    }
    return &levels_[levelIdx];
}

bool MerkleTree::getRoot(HashDigest& outRoot) const {
    if (isEmpty_ || levelCount_ == 0 || levels_[levelCount_ - 1].count == 0) {
        return false;
    }
    std::memcpy(outRoot.bytes, levels_[levelCount_ - 1].hashes[0].bytes, SHA256_DIGEST_SIZE);
    return true;
}

bool MerkleTree::getRootHex(char outHex[SHA256_HEX_LENGTH + 1]) const {
    HashDigest root;
    if (!getRoot(root)) {
        outHex[0] = '\0';
        return false;
    }
    digestToHex(root.bytes, outHex);
    return true;
}

} // namespace merkleguard
