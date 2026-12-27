#include "integrity_checker.h"
#include <cstring>

namespace merkleguard {

TamperReport::TamperReport()
    : intact(false),
      sameBlockCount(false),
      usedRecursiveLocalization(false),
      comparisonsCount(0),
      prunedSubtrees(0),
      referenceBlockCount(0),
      currentBlockCount(0),
      entries_(nullptr),
      count_(0),
      capacity_(0) {}

TamperReport::~TamperReport() {
    clear();
}

void TamperReport::clear() {
    delete[] entries_;
    entries_ = nullptr;
    count_ = 0;
    capacity_ = 0;
    intact = false;
    sameBlockCount = false;
    usedRecursiveLocalization = false;
    comparisonsCount = 0;
    prunedSubtrees = 0;
    referenceBlockCount = 0;
    currentBlockCount = 0;
}

bool TamperReport::allocate(size_t capacity) {
    delete[] entries_;
    entries_ = nullptr;
    count_ = 0;
    capacity_ = 0;
    if (capacity == 0) return true;
    entries_ = new TamperedBlockInfo[capacity];
    capacity_ = capacity;
    return true;
}

bool TamperReport::addEntry(const TamperedBlockInfo& entry) {
    if (count_ >= capacity_ || entries_ == nullptr) {
        return false;
    }
    entries_[count_++] = entry;
    return true;
}

const TamperedBlockInfo* TamperReport::getEntry(size_t i) const {
    if (i >= count_ || entries_ == nullptr) {
        return nullptr;
    }
    return &entries_[i];
}

namespace {

/**
 * Recursive LOCATE-TAMPER(level, index):
 * Precondition: referenceTree and currentTree have the exact same blockCount.
 * Stops exploring a subtree immediately when node digests match.
 * Time Complexity:  O(k log n), worst case O(n).
 * Space Complexity: O(log n) recursion stack depth.
 */
void locateTamperRecursive(
    const MerkleTree& refTree,
    const MerkleTree& curTree,
    const BlockList& refBlocks,
    const BlockList& curBlocks,
    size_t level,
    size_t index,
    TamperReport& report
) {
    const TreeLevel* refLvl = refTree.getLevel(level);
    const TreeLevel* curLvl = curTree.getLevel(level);
    if (refLvl == nullptr || curLvl == nullptr || index >= refLvl->count || index >= curLvl->count) {
        return;
    }

    report.comparisonsCount++;
    if (digestsEqual(refLvl->hashes[index].bytes, curLvl->hashes[index].bytes)) {
        report.prunedSubtrees++;
        return;
    }

    if (level == 0) {
        TamperedBlockInfo info;
        std::memset(&info, 0, sizeof(info));
        info.blockIndex = index;
        info.status = DIFF_MODIFIED;
        info.hasOriginalHash = true;
        info.hasCurrentHash = true;
        info.originalHash = refLvl->hashes[index];
        info.currentHash = curLvl->hashes[index];
        const DataBlock* rb = refBlocks.getBlock(index);
        const DataBlock* cb = curBlocks.getBlock(index);
        info.originalSize = rb ? rb->length : 0;
        info.currentSize = cb ? cb->length : 0;
        report.addEntry(info);
        return;
    }

    const TreeNodeMeta& meta = curLvl->meta[index];
    locateTamperRecursive(refTree, curTree, refBlocks, curBlocks, level - 1, meta.leftChildIndex, report);
    if (meta.hasRightChild) {
        locateTamperRecursive(refTree, curTree, refBlocks, curBlocks, level - 1, meta.rightChildIndex, report);
    }
}

} // anonymous namespace

bool detectTampering(
    const MerkleTree& referenceTree,
    const MerkleTree& currentTree,
    const BlockList& referenceBlocks,
    const BlockList& currentBlocks,
    TamperReport& outReport
) {
    outReport.clear();
    outReport.referenceBlockCount = referenceTree.getBlockCount();
    outReport.currentBlockCount = currentTree.getBlockCount();

    // Handle empty trees
    if (referenceTree.isEmpty() && currentTree.isEmpty()) {
        outReport.intact = true;
        outReport.sameBlockCount = true;
        outReport.comparisonsCount = 1;
        return true;
    }

    if (referenceTree.isEmpty() != currentTree.isEmpty()) {
        outReport.intact = false;
        outReport.sameBlockCount = false;
        outReport.comparisonsCount = 1;
        size_t total = referenceTree.isEmpty() ? currentTree.getBlockCount() : referenceTree.getBlockCount();
        outReport.allocate(total);
        if (referenceTree.isEmpty()) {
            const TreeLevel* curLeaves = currentTree.getLevel(0);
            for (size_t i = 0; i < currentTree.getBlockCount(); ++i) {
                TamperedBlockInfo info;
                std::memset(&info, 0, sizeof(info));
                info.blockIndex = i;
                info.status = DIFF_ADDED;
                info.hasCurrentHash = true;
                info.currentHash = curLeaves->hashes[i];
                const DataBlock* cb = currentBlocks.getBlock(i);
                info.currentSize = cb ? cb->length : 0;
                outReport.addEntry(info);
            }
        } else {
            const TreeLevel* refLeaves = referenceTree.getLevel(0);
            for (size_t i = 0; i < referenceTree.getBlockCount(); ++i) {
                TamperedBlockInfo info;
                std::memset(&info, 0, sizeof(info));
                info.blockIndex = i;
                info.status = DIFF_REMOVED;
                info.hasOriginalHash = true;
                info.originalHash = refLeaves->hashes[i];
                const DataBlock* rb = referenceBlocks.getBlock(i);
                info.originalSize = rb ? rb->length : 0;
                outReport.addEntry(info);
            }
        }
        return true;
    }

    HashDigest refRoot;
    HashDigest curRoot;
    referenceTree.getRoot(refRoot);
    currentTree.getRoot(curRoot);

    if (digestsEqual(refRoot.bytes, curRoot.bytes)) {
        outReport.intact = true;
        outReport.sameBlockCount = (referenceTree.getBlockCount() == currentTree.getBlockCount());
        outReport.comparisonsCount = 1;
        outReport.prunedSubtrees = 1;
        return true;
    }

    outReport.intact = false;

    if (referenceTree.getBlockCount() == currentTree.getBlockCount()) {
        outReport.sameBlockCount = true;
        outReport.usedRecursiveLocalization = true;
        outReport.allocate(currentTree.getBlockCount());
        locateTamperRecursive(
            referenceTree,
            currentTree,
            referenceBlocks,
            currentBlocks,
            currentTree.getLevelCount() - 1,
            0,
            outReport
        );
        return true;
    }

    // Different block counts: report overlapping modifications + additions/removals
    outReport.sameBlockCount = false;
    outReport.usedRecursiveLocalization = false;
    const size_t nRef = referenceTree.getBlockCount();
    const size_t nCur = currentTree.getBlockCount();
    const size_t maxCount = (nRef > nCur) ? nRef : nCur;
    const size_t minCount = (nRef < nCur) ? nRef : nCur;
    outReport.allocate(maxCount);
    outReport.comparisonsCount = 1; // Root check

    const TreeLevel* refLeaves = referenceTree.getLevel(0);
    const TreeLevel* curLeaves = currentTree.getLevel(0);

    for (size_t i = 0; i < minCount; ++i) {
        outReport.comparisonsCount++;
        if (!digestsEqual(refLeaves->hashes[i].bytes, curLeaves->hashes[i].bytes)) {
            TamperedBlockInfo info;
            std::memset(&info, 0, sizeof(info));
            info.blockIndex = i;
            info.status = DIFF_MODIFIED;
            info.hasOriginalHash = true;
            info.hasCurrentHash = true;
            info.originalHash = refLeaves->hashes[i];
            info.currentHash = curLeaves->hashes[i];
            const DataBlock* rb = referenceBlocks.getBlock(i);
            const DataBlock* cb = currentBlocks.getBlock(i);
            info.originalSize = rb ? rb->length : 0;
            info.currentSize = cb ? cb->length : 0;
            outReport.addEntry(info);
        }
    }

    if (nCur > nRef) {
        for (size_t i = nRef; i < nCur; ++i) {
            TamperedBlockInfo info;
            std::memset(&info, 0, sizeof(info));
            info.blockIndex = i;
            info.status = DIFF_ADDED;
            info.hasCurrentHash = true;
            info.currentHash = curLeaves->hashes[i];
            const DataBlock* cb = currentBlocks.getBlock(i);
            info.currentSize = cb ? cb->length : 0;
            outReport.addEntry(info);
        }
    } else {
        for (size_t i = nCur; i < nRef; ++i) {
            TamperedBlockInfo info;
            std::memset(&info, 0, sizeof(info));
            info.blockIndex = i;
            info.status = DIFF_REMOVED;
            info.hasOriginalHash = true;
            info.originalHash = refLeaves->hashes[i];
            const DataBlock* rb = referenceBlocks.getBlock(i);
            info.originalSize = rb ? rb->length : 0;
            outReport.addEntry(info);
        }
    }

    return true;
}

} // namespace merkleguard
