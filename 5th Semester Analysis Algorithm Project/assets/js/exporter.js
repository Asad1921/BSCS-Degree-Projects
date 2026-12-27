/**
 * MerkleGuard Export & Report Center Module
 *
 * Generates structured JSON reports (Merkle Root, Full Tree & Block Hashes,
 * Merkle Proof, Integrity Verification Report) and CSV benchmark tables.
 * Includes strict JSON validation for imported verification artifacts.
 */

import { isValidSha256Hex } from './crypto.js';

const ROOT_SECURITY_NOTICE =
    'A JSON export records a computed Merkle root and metadata locally. ' +
    'Storing a root in JSON does not cryptographically authenticate its origin ' +
    '(digital signatures and PKI are outside the project scope).';

/**
 * Builds a concise Merkle Root export JSON object.
 */
export function buildRootExportJson(dataset) {
    if (!dataset || !dataset.tree) {
        throw new Error('No Merkle tree is currently built.');
    }
    return {
        application: 'MerkleGuard',
        exportType: 'merkle-root',
        exportedAt: new Date().toISOString(),
        hashAlgorithm: 'SHA-256 (0x00 leaf / 0x01 internal)',
        datasetName: dataset.name,
        originalSizeBytes: dataset.originalSize,
        chunkSizeBytes: dataset.blockSize,
        totalBlocks: dataset.tree.blockCount,
        treeHeight: dataset.tree.height,
        merkleRoot: dataset.tree.rootHex,
        securityNotice: ROOT_SECURITY_NOTICE
    };
}

/**
 * Builds a complete Tree Metadata & Block Hashes export JSON object.
 */
export function buildTreeExportJson(dataset) {
    if (!dataset || !dataset.tree) {
        throw new Error('No Merkle tree is currently built.');
    }
    const { tree, chunkInfo } = dataset;
    return {
        application: 'MerkleGuard',
        exportType: 'merkle-tree-summary',
        exportedAt: new Date().toISOString(),
        hashAlgorithm: 'SHA-256 (0x00 leaf / 0x01 internal)',
        oddNodeRule: 'promote-unchanged',
        datasetName: dataset.name,
        originalSizeBytes: dataset.originalSize,
        chunkSizeBytes: dataset.blockSize,
        totalBlocks: tree.blockCount,
        finalBlockSizeBytes: chunkInfo.finalBlockSize,
        treeHeight: tree.height,
        totalNodes: tree.totalNodes,
        hashOperations: tree.hashOpsCount,
        promotedNodes: tree.promotedCount,
        merkleRoot: tree.rootHex,
        blockHashes: tree.isEmpty
            ? []
            : tree.hexLevels[0].map((hash, index) => ({
                blockIndex: index,
                byteSize: chunkInfo.blockSizes[index],
                leafHash: hash
            })),
        levelCounts: tree.hexLevels.map((lvl, levelIndex) => ({
            level: levelIndex,
            nodeCount: lvl.length
        })),
        securityNotice: ROOT_SECURITY_NOTICE
    };
}

/**
 * Builds a structured Integrity Verification Report JSON object.
 */
export function buildIntegrityReportJson(report, options = {}) {
    if (!report) {
        throw new Error('No integrity comparison report is available.');
    }
    return {
        application: 'MerkleGuard',
        exportType: 'integrity-report',
        exportedAt: new Date().toISOString(),
        hashAlgorithm: 'SHA-256 (0x00 leaf / 0x01 internal)',
        chunkSizeBytes: options.blockSize ?? null,
        referenceDatasetName: options.referenceName || 'Reference Dataset',
        currentDatasetName: options.currentName || 'Current Dataset',
        integrityStatus: report.status,
        intact: report.intact,
        algorithmUsed: report.algorithmUsed,
        referenceRoot: report.referenceRoot,
        currentRoot: report.currentRoot,
        referenceBlocks: report.referenceBlockCount,
        currentBlocks: report.currentBlockCount,
        modificationCount: report.modificationCount,
        comparisonsPerformed: report.comparisonsCount,
        subtreesPruned: report.prunedSubtrees,
        modifiedBlocks: report.modifiedBlocks,
        addedBlocks: report.addedBlocks,
        removedBlocks: report.removedBlocks,
        summary: report.summary,
        securityNotice: ROOT_SECURITY_NOTICE
    };
}

/**
 * Converts benchmark run results into a RFC 4180 CSV string.
 */
export function buildBenchmarkCsv(benchmarkRun) {
    if (!benchmarkRun || !Array.isArray(benchmarkRun.rows) || benchmarkRun.rows.length === 0) {
        throw new Error('No benchmark results available to export.');
    }

    const headers = [
        'BlockCount',
        'BlockSizeBytes',
        'Trials',
        'TreeHeight',
        'TotalNodes',
        'BuildMinMs',
        'BuildAvgMs',
        'BuildMaxMs',
        'ProofGenMinMs',
        'ProofGenAvgMs',
        'ProofGenMaxMs',
        'ProofVerifyMinMs',
        'ProofVerifyAvgMs',
        'ProofVerifyMaxMs',
        'UpdateMinMs',
        'UpdateAvgMs',
        'UpdateMaxMs',
        'TamperDetectMinMs',
        'TamperDetectAvgMs',
        'TamperDetectMaxMs'
    ];

    const lines = [headers.join(',')];
    for (const r of benchmarkRun.rows) {
        const vals = [
            r.blockCount,
            r.blockSize,
            r.trials,
            r.treeHeight,
            r.totalNodes,
            r.build.min.toFixed(4),
            r.build.avg.toFixed(4),
            r.build.max.toFixed(4),
            r.proofGen.min.toFixed(4),
            r.proofGen.avg.toFixed(4),
            r.proofGen.max.toFixed(4),
            r.proofVerify.min.toFixed(4),
            r.proofVerify.avg.toFixed(4),
            r.proofVerify.max.toFixed(4),
            r.update.min.toFixed(4),
            r.update.avg.toFixed(4),
            r.update.max.toFixed(4),
            r.tamper.min.toFixed(4),
            r.tamper.avg.toFixed(4),
            r.tamper.max.toFixed(4)
        ];
        lines.push(vals.join(','));
    }

    return lines.join('\n');
}

/**
 * Validates an imported MerkleGuard JSON report (root, tree summary, or proof).
 */
export function validateImportedArtifactJson(text) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (err) {
        return { valid: false, error: `Invalid JSON syntax: ${err.message}` };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { valid: false, error: 'Imported JSON must be a JSON object.' };
    }

    const root = parsed.merkleRoot || parsed.expectedRoot || parsed.referenceRoot;
    if (root !== undefined && root !== null && !isValidSha256Hex(root)) {
        return { valid: false, error: 'Invalid Merkle root digest format (expected 64 hex characters).' };
    }

    return {
        valid: true,
        exportType: parsed.exportType || 'unknown',
        data: parsed
    };
}

/**
 * Triggers a client-side file download via Blob URL.
 */
export function downloadTextFile(filename, content, mimeType = 'application/json') {
    const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
