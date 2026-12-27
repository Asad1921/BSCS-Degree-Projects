#ifndef MERKLEGUARD_MERKLE_TREE_H
#define MERKLEGUARD_MERKLE_TREE_H

#include "sha256.h"
#include <cstddef>
#include <cstdint>

namespace merkleguard {

struct HashDigest {
    uint8_t bytes[SHA256_DIGEST_SIZE];
};

struct DataBlock {
    uint8_t* data;
    size_t length;
};

/**
 * Manually managed dynamic array of fixed-size byte chunks.
 * Avoids std::vector and templates as required by the AoA C++ specification.
 */
class BlockList {
public:
    BlockList();
    ~BlockList();

    // Prevent accidental shallow copies; use cloneFrom() for explicit deep copy.
    BlockList(const BlockList&) = delete;
    BlockList& operator=(const BlockList&) = delete;

    void clear();
    bool chunkFromBytes(const uint8_t* input, size_t inputLen, size_t chunkSize);
    bool replaceBlock(size_t index, const uint8_t* newData, size_t newLen);
    bool cloneFrom(const BlockList& other);

    size_t getCount() const { return count_; }
    size_t getBlockSize() const { return blockSize_; }
    size_t getTotalBytes() const { return totalBytes_; }
    const DataBlock* getBlock(size_t index) const;

private:
    DataBlock* blocks_;
    size_t count_;
    size_t blockSize_;
    size_t totalBytes_;
};

struct TreeNodeMeta {
    bool promoted;
    size_t leftChildIndex;
    size_t rightChildIndex;
    bool hasRightChild;
};

struct TreeLevel {
    HashDigest* hashes;
    TreeNodeMeta* meta;
    size_t count;
};

/**
 * Binary Merkle Tree using domain separation (0x00 leaf / 0x01 internal)
 * and unchanged odd-node promotion.
 */
class MerkleTree {
public:
    MerkleTree();
    ~MerkleTree();

    MerkleTree(const MerkleTree&) = delete;
    MerkleTree& operator=(const MerkleTree&) = delete;

    void clear();
    bool build(const BlockList& list);
    bool cloneFrom(const MerkleTree& other);

    /**
     * Updates a single block and recomputes only its O(log n) ancestor path.
     * Precondition: tree is non-empty and blockIndex < blockCount.
     */
    bool updateBlock(
        BlockList& list,
        size_t blockIndex,
        const uint8_t* newData,
        size_t newLen,
        HashDigest& outPrevBlockHash,
        HashDigest& outNewBlockHash,
        HashDigest& outPrevRoot,
        HashDigest& outNewRoot,
        size_t& outHashesRecomputed
    );

    bool isEmpty() const { return isEmpty_; }
    size_t getBlockCount() const { return blockCount_; }
    size_t getLevelCount() const { return levelCount_; }
    size_t getHeight() const { return levelCount_ > 0 ? levelCount_ - 1 : 0; }
    size_t getTotalNodes() const { return totalNodes_; }
    size_t getHashOpsCount() const { return hashOpsCount_; }
    size_t getPromotedCount() const { return promotedCount_; }

    const TreeLevel* getLevel(size_t levelIdx) const;
    bool getRoot(HashDigest& outRoot) const;
    bool getRootHex(char outHex[SHA256_HEX_LENGTH + 1]) const;

private:
    TreeLevel* levels_;
    size_t levelCount_;
    size_t blockCount_;
    size_t totalNodes_;
    size_t hashOpsCount_;
    size_t promotedCount_;
    bool isEmpty_;
};

} // namespace merkleguard

#endif // MERKLEGUARD_MERKLE_TREE_H
