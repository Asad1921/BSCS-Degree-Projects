/**
 * MerkleGuard Data Input & Chunking Module
 *
 * Splits raw byte streams (from UTF-8 text or File API binary reads) into
 * fixed-size blocks of `blockSize` bytes, with a possibly smaller final block.
 *
 * Empty Input Policy (Consistent across JS and C++):
 *   An empty input (0 bytes) produces 0 blocks (n = 0).
 *   Building a tree from 0 blocks yields an empty tree state (root = null,
 *   levels = [], height = 0) rather than fabricating a synthetic empty block.
 */

export const VALID_BLOCK_SIZES = Object.freeze([256, 512, 1024, 2048, 4096]);
export const DEFAULT_BLOCK_SIZE = 1024;
export const MIN_BLOCK_SIZE = 1;
export const MAX_BLOCK_SIZE = 16 * 1024 * 1024; // 16 MiB safety bound

/**
 * Validates a block size in bytes.
 *
 * @param {number} blockSize
 * @returns {number} Validated integer block size.
 */
export function validateBlockSize(blockSize) {
    const parsed = Number(blockSize);
    if (!Number.isInteger(parsed) || parsed < MIN_BLOCK_SIZE || parsed > MAX_BLOCK_SIZE) {
        throw new Error(
            `Invalid block size (${blockSize}). Must be an integer between ${MIN_BLOCK_SIZE} and ${MAX_BLOCK_SIZE} bytes.`
        );
    }
    return parsed;
}

/**
 * Splits a Uint8Array into fixed-size Uint8Array chunks.
 * Never converts binary bytes into text; preserves exact byte values.
 *
 * Time Complexity:  O(N) where N is bytes.byteLength (creates zero-copy views or slices).
 * Space Complexity: O(n) block references where n = ceil(N / blockSize).
 *
 * @param {Uint8Array} bytes
 * @param {number} [blockSize=DEFAULT_BLOCK_SIZE]
 * @returns {{
 *   originalSize: number,
 *   blockSize: number,
 *   totalBlocks: number,
 *   fullBlocks: number,
 *   finalBlockSize: number,
 *   blockSizes: number[],
 *   blocks: Uint8Array[]
 * }}
 */
export function chunkBytes(bytes, blockSize = DEFAULT_BLOCK_SIZE) {
    if (!(bytes instanceof Uint8Array)) {
        throw new TypeError('chunkBytes expects a Uint8Array.');
    }
    const validSize = validateBlockSize(blockSize);
    const originalSize = bytes.byteLength;

    if (originalSize === 0) {
        return {
            originalSize: 0,
            blockSize: validSize,
            totalBlocks: 0,
            fullBlocks: 0,
            finalBlockSize: 0,
            blockSizes: [],
            blocks: []
        };
    }

    const totalBlocks = Math.ceil(originalSize / validSize);
    const blocks = new Array(totalBlocks);
    const blockSizes = new Array(totalBlocks);

    for (let i = 0; i < totalBlocks; i++) {
        const start = i * validSize;
        const end = Math.min(start + validSize, originalSize);
        // Copy each chunk so subsequent block updates never alias the original buffer
        blocks[i] = bytes.slice(start, end);
        blockSizes[i] = end - start;
    }

    const finalBlockSize = blockSizes[totalBlocks - 1];
    const fullBlocks = finalBlockSize === validSize ? totalBlocks : totalBlocks - 1;

    return {
        originalSize,
        blockSize: validSize,
        totalBlocks,
        fullBlocks,
        finalBlockSize,
        blockSizes,
        blocks
    };
}

/**
 * Reads a browser File or Blob as raw bytes without text conversion.
 *
 * @param {File|Blob} file
 * @returns {Promise<Uint8Array>}
 */
export async function readFileAsBytes(file) {
    if (!file) {
        throw new Error('No file provided.');
    }
    if (typeof file.arrayBuffer === 'function') {
        const buffer = await file.arrayBuffer();
        return new Uint8Array(buffer);
    }
    // Fallback for older FileReader implementations
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (reader.result instanceof ArrayBuffer) {
                resolve(new Uint8Array(reader.result));
            } else {
                reject(new Error('Failed to read file as ArrayBuffer.'));
            }
        };
        reader.onerror = () => reject(reader.error || new Error('File read failed.'));
        reader.readAsArrayBuffer(file);
    });
}

/**
 * Formats a byte count into a human-readable string (B, KiB, MiB).
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatByteSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KiB (${bytes.toLocaleString()} B)`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB (${bytes.toLocaleString()} B)`;
}
