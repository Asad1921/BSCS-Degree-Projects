/**
 * MerkleGuard Sample Demonstration Datasets
 *
 * Provides deterministic, realistic datasets for classroom evaluation and
 * one-click tamper detection demonstrations. All hashes and roots are
 * computed live via Web Crypto SHA-256 — nothing is hardcoded.
 */

/**
 * Pads a string with spaces (up to targetByteLen) so each conceptual block
 * occupies an exact chunk boundary (e.g., 256 bytes) when demonstrated with
 * standard block sizes, allowing single-block tamper isolation without
 * shifting subsequent block offsets.
 *
 * @param {string} label
 * @param {number} targetByteLen
 * @returns {string}
 */
function formatFixedBlockText(label, targetByteLen) {
    const encoder = new TextEncoder();
    const base = label;
    const baseLen = encoder.encode(base).byteLength;
    if (baseLen >= targetByteLen) {
        return base.slice(0, targetByteLen);
    }
    const padCount = targetByteLen - baseLen - 1;
    return base + ' '.repeat(Math.max(0, padCount)) + '\n';
}

export const SAMPLE_DATASETS = [
    {
        id: 'proposal-4-blocks',
        title: '4-Block Integrity Demo (256 B blocks)',
        description:
            'Section 18 classroom demo: 4 blocks ("Hello MerkleGuard", "Data Integrity", "SHA-256 Hashing", "Analysis of Algorithms") padded to 256-byte boundaries.',
        recommendedBlockSize: 256,
        buildText() {
            return [
                formatFixedBlockText('Hello MerkleGuard', 256),
                formatFixedBlockText('Data Integrity', 256),
                formatFixedBlockText('SHA-256 Hashing', 256),
                formatFixedBlockText('Analysis of Algorithms', 256)
            ].join('');
        },
        buildTamperedText() {
            return [
                formatFixedBlockText('Hello MerkleGuard', 256),
                formatFixedBlockText('Data Integrity Changed', 256),
                formatFixedBlockText('SHA-256 Hashing', 256),
                formatFixedBlockText('Analysis of Algorithms', 256)
            ].join('');
        },
        tamperSummary: 'Modified Block #1 ("Data Integrity" -> "Data Integrity Changed")'
    },
    {
        id: 'odd-5-blocks',
        title: '5-Block Odd-Node Promotion Demo (256 B blocks)',
        description:
            'Demonstrates unchanged odd-node promotion across tree levels (5 leaves -> 3 nodes -> 2 nodes -> 1 root).',
        recommendedBlockSize: 256,
        buildText() {
            return [
                formatFixedBlockText('Block 0: Genesis Audit Record — Namal University', 256),
                formatFixedBlockText('Block 1: Course CSC-232 Analysis of Algorithms', 256),
                formatFixedBlockText('Block 2: RFC 6962 Domain Separation 0x00 / 0x01', 256),
                formatFixedBlockText('Block 3: Merkle Audit Proof Verification O(log n)', 256),
                formatFixedBlockText('Block 4: Unpaired Odd Leaf Promoted Unchanged', 256)
            ].join('');
        },
        buildTamperedText() {
            return [
                formatFixedBlockText('Block 0: Genesis Audit Record — Namal University', 256),
                formatFixedBlockText('Block 1: Course CSC-232 Analysis of Algorithms', 256),
                formatFixedBlockText('Block 2: RFC 6962 Domain Separation 0x00 / 0x01', 256),
                formatFixedBlockText('Block 3: Merkle Audit Proof Verification O(log n)', 256),
                formatFixedBlockText('Block 4: Unpaired Odd Leaf TAMPERED!', 256)
            ].join('');
        },
        tamperSummary: 'Modified Block #4 (odd promoted leaf)'
    },
    {
        id: 'security-log-8-blocks',
        title: '8-Block Security Audit Log (1024 B blocks)',
        description:
            '8 KiB simulated security event log split at the default 1024-byte block size (8 blocks, height 3).',
        recommendedBlockSize: 1024,
        buildText() {
            const entries = [];
            for (let i = 0; i < 8; i++) {
                const line =
                    `[AUDIT-LOG-BLOCK-${i}] timestamp=2026-11-15T10:0${i}:00Z ` +
                    `service=merkleguard-verifier status=OK seq=${1000 + i} ` +
                    `notes="Routine integrity checkpoint for partition #${i}"`;
                entries.push(formatFixedBlockText(line, 1024));
            }
            return entries.join('');
        },
        buildTamperedText() {
            const entries = [];
            for (let i = 0; i < 8; i++) {
                const status = i === 2 || i === 6 ? 'ALERT_TAMPERED' : 'OK';
                const line =
                    `[AUDIT-LOG-BLOCK-${i}] timestamp=2026-11-15T10:0${i}:00Z ` +
                    `service=merkleguard-verifier status=${status} seq=${1000 + i} ` +
                    `notes="Routine integrity checkpoint for partition #${i}"`;
                entries.push(formatFixedBlockText(line, 1024));
            }
            return entries.join('');
        },
        tamperSummary: 'Modified Block #2 and Block #6 in 8-block audit log'
    }
];

export function getSampleDatasetById(id) {
    return SAMPLE_DATASETS.find((s) => s.id === id) || SAMPLE_DATASETS[0];
}
