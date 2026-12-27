#ifndef MERKLEGUARD_INTEGRITY_CHECKER_H
#define MERKLEGUARD_INTEGRITY_CHECKER_H

#include "merkle_tree.h"
#include <cstddef>

namespace merkleguard {

enum BlockDiffStatus {
    DIFF_MODIFIED = 0,
    DIFF_ADDED = 1,
    DIFF_REMOVED = 2
};

struct TamperedBlockInfo {
    size_t blockIndex;
    BlockDiffStatus status;
    bool hasOriginalHash;
    bool hasCurrentHash;
    HashDigest originalHash;
    HashDigest currentHash;
    size_t originalSize;
    size_t currentSize;
};

/**
 * Manually managed report for integrity comparison and tamper localization.
 * Avoids std::vector and templates.
 */
class TamperReport {
public:
    TamperReport();
    ~TamperReport();

    TamperReport(const TamperReport&) = delete;
    TamperReport& operator=(const TamperReport&) = delete;

    void clear();
    bool allocate(size_t capacity);
    bool addEntry(const TamperedBlockInfo& entry);

    bool intact;
    bool sameBlockCount;
    bool usedRecursiveLocalization;
    size_t comparisonsCount;
    size_t prunedSubtrees;
    size_t referenceBlockCount;
    size_t currentBlockCount;

    size_t getModificationCount() const { return count_; }
    const TamperedBlockInfo* getEntry(size_t i) const;

private:
    TamperedBlockInfo* entries_;
    size_t count_;
    size_t capacity_;
};

/**
 * Compares referenceTree against currentTree.
 * Uses primary recursive LOCATE-TAMPER(a, b) when both trees have the same
 * number of blocks, and structural comparison when block counts differ.
 */
bool detectTampering(
    const MerkleTree& referenceTree,
    const MerkleTree& currentTree,
    const BlockList& referenceBlocks,
    const BlockList& currentBlocks,
    TamperReport& outReport
);

} // namespace merkleguard

#endif // MERKLEGUARD_INTEGRITY_CHECKER_H
