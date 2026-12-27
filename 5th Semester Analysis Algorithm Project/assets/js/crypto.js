/**
 * MerkleGuard Cryptographic Utilities Module
 *
 * Implements SHA-256 hashing via the browser Web Crypto API along with
 * domain-separated Merkle node hashing (RFC 6962 style):
 *   - Leaf hash:     H(0x00 || blockBytes)
 *   - Internal hash: H(0x01 || leftHashBytes || rightHashBytes)
 *
 * All internal node concatenations operate strictly on raw 32-byte digests,
 * never on 64-character hexadecimal string representations.
 */

export const HASH_BYTE_LENGTH = 32;
export const HASH_HEX_LENGTH = 64;
export const LEAF_PREFIX = 0x00;
export const INTERNAL_PREFIX = 0x01;

/**
 * Verifies that Web Crypto SubtleCrypto SHA-256 is available in the runtime.
 * Web Crypto requires a secure context (HTTPS, localhost, or 127.0.0.1) in browsers.
 *
 * @throws {Error} When SubtleCrypto is unavailable.
 */
export function ensureWebCrypto() {
    if (
        typeof globalThis.crypto === 'undefined' ||
        typeof globalThis.crypto.subtle === 'undefined' ||
        typeof globalThis.crypto.subtle.digest !== 'function'
    ) {
        throw new Error(
            'Web Crypto API (crypto.subtle.digest) is unavailable. ' +
            'Please run MerkleGuard over HTTPS or a local HTTP server (localhost / 127.0.0.1), ' +
            'not directly via a restricted file:// context.'
        );
    }
}

/**
 * Concatenates multiple Uint8Array buffers into a single contiguous Uint8Array.
 *
 * Time Complexity:  O(M) where M is the total number of bytes across all arrays.
 * Space Complexity: O(M) for the newly allocated output buffer.
 *
 * @param {...Uint8Array} arrays
 * @returns {Uint8Array}
 */
export function concatBytes(...arrays) {
    let totalLength = 0;
    for (const arr of arrays) {
        if (!(arr instanceof Uint8Array)) {
            throw new TypeError('concatBytes expects Uint8Array arguments.');
        }
        totalLength += arr.byteLength;
    }

    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const arr of arrays) {
        result.set(arr, offset);
        offset += arr.byteLength;
    }
    return result;
}

/**
 * Converts raw bytes to a lowercase hexadecimal string.
 *
 * Time Complexity:  O(M) where M is bytes.length.
 * Space Complexity: O(M) for the resulting 2M-character string.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToHex(bytes) {
    if (!(bytes instanceof Uint8Array)) {
        throw new TypeError('bytesToHex expects a Uint8Array.');
    }
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
}

/**
 * Converts a hexadecimal string into a Uint8Array.
 *
 * Time Complexity:  O(L) where L is the hex string length.
 * Space Complexity: O(L/2).
 *
 * @param {string} hex
 * @returns {Uint8Array}
 */
export function hexToBytes(hex) {
    if (typeof hex !== 'string') {
        throw new TypeError('hexToBytes expects a string.');
    }
    const clean = hex.trim().toLowerCase();
    if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
        throw new Error('Invalid hexadecimal string.');
    }

    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
}

/**
 * Validates whether a string is a valid 64-character SHA-256 hex digest.
 *
 * @param {string} hex
 * @returns {boolean}
 */
export function isValidSha256Hex(hex) {
    return typeof hex === 'string' && /^[0-9a-fA-F]{64}$/.test(hex.trim());
}

/**
 * Encodes a JavaScript string into UTF-8 bytes.
 *
 * @param {string} text
 * @returns {Uint8Array}
 */
export function utf8ToBytes(text) {
    if (typeof text !== 'string') {
        throw new TypeError('utf8ToBytes expects a string.');
    }
    return new TextEncoder().encode(text);
}

/**
 * Produces a safe, human-readable text/hex preview for raw block bytes
 * without interpreting control characters or injecting HTML.
 *
 * @param {Uint8Array} bytes
 * @param {number} [maxChars=80]
 * @returns {{ textPreview: string, hexPreview: string, isPrintableText: boolean }}
 */
export function bytesToSafePreview(bytes, maxChars = 80) {
    if (!(bytes instanceof Uint8Array)) {
        return { textPreview: '', hexPreview: '', isPrintableText: true };
    }
    if (bytes.length === 0) {
        return { textPreview: '<empty block (0 bytes)>', hexPreview: '', isPrintableText: true };
    }

    let printable = true;
    const sampleLen = Math.min(bytes.length, 256);
    for (let i = 0; i < sampleLen; i++) {
        const b = bytes[i];
        const isWhitespace = b === 0x09 || b === 0x0a || b === 0x0d;
        const isAsciiPrintable = b >= 0x20 && b <= 0x7e;
        const isUtf8Multibyte = b >= 0x80;
        if (!isWhitespace && !isAsciiPrintable && !isUtf8Multibyte) {
            printable = false;
            break;
        }
    }

    let textPreview = '';
    if (printable) {
        try {
            const decoder = new TextDecoder('utf-8', { fatal: true });
            const decoded = decoder.decode(bytes.subarray(0, maxChars * 2));
            const normalized = decoded.replace(/[\r\n\t]+/g, ' ');
            textPreview = normalized.length > maxChars
                ? normalized.slice(0, maxChars) + '...'
                : normalized;
        } catch {
            printable = false;
        }
    }

    const hexSample = bytesToHex(bytes.subarray(0, Math.min(bytes.length, 24)));
    const hexPreview = bytes.length > 24 ? `${hexSample}...` : hexSample;

    if (!printable) {
        textPreview = `[Binary data: ${bytes.length} bytes] 0x${hexPreview}`;
    }

    return { textPreview, hexPreview, isPrintableText: printable };
}

/**
 * Computes raw SHA-256 digest (32 bytes) using Web Crypto API.
 *
 * Time Complexity:  O(M) where M is data.byteLength.
 * Space Complexity: O(1) output (32 bytes fixed digest).
 *
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>}
 */
export async function sha256(data) {
    if (!(data instanceof Uint8Array)) {
        throw new TypeError('sha256 expects a Uint8Array.');
    }
    ensureWebCrypto();
    const digestBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
    return new Uint8Array(digestBuffer);
}

/**
 * Computes a domain-separated Merkle leaf hash: H(0x00 || block).
 * Prevents second-preimage attacks where an internal node is passed as a leaf block.
 *
 * Time Complexity:  O(|block|)
 * Space Complexity: O(|block|) temporary buffer for prefixed input + 32-byte digest.
 *
 * @param {Uint8Array} blockBytes
 * @returns {Promise<Uint8Array>}
 */
export async function hashLeaf(blockBytes) {
    if (!(blockBytes instanceof Uint8Array)) {
        throw new TypeError('hashLeaf expects a Uint8Array.');
    }
    const prefixed = new Uint8Array(1 + blockBytes.byteLength);
    prefixed[0] = LEAF_PREFIX;
    prefixed.set(blockBytes, 1);
    return sha256(prefixed);
}

/**
 * Computes a domain-separated Merkle internal node hash:
 *   H(0x01 || leftChildHash || rightChildHash)
 * Concatenates raw 32-byte digests (total 65-byte input to SHA-256).
 *
 * Time Complexity:  O(1) — hashes a fixed 65-byte buffer.
 * Space Complexity: O(1) — fixed 65-byte temporary buffer + 32-byte output.
 *
 * @param {Uint8Array} leftHashBytes
 * @param {Uint8Array} rightHashBytes
 * @returns {Promise<Uint8Array>}
 */
export async function hashInternal(leftHashBytes, rightHashBytes) {
    if (!(leftHashBytes instanceof Uint8Array) || !(rightHashBytes instanceof Uint8Array)) {
        throw new TypeError('hashInternal expects Uint8Array child digests.');
    }
    if (
        leftHashBytes.byteLength !== HASH_BYTE_LENGTH ||
        rightHashBytes.byteLength !== HASH_BYTE_LENGTH
    ) {
        throw new Error(
            `Internal node hashing requires raw ${HASH_BYTE_LENGTH}-byte digests ` +
            `(received ${leftHashBytes.byteLength} and ${rightHashBytes.byteLength} bytes).`
        );
    }

    const prefixed = new Uint8Array(1 + HASH_BYTE_LENGTH * 2);
    prefixed[0] = INTERNAL_PREFIX;
    prefixed.set(leftHashBytes, 1);
    prefixed.set(rightHashBytes, 1 + HASH_BYTE_LENGTH);
    return sha256(prefixed);
}

/**
 * Truncates a 64-char hash for compact UI display while keeping prefix and suffix identifiable.
 *
 * @param {string} hex
 * @param {number} [head=8]
 * @param {number} [tail=6]
 * @returns {string}
 */
export function truncateHash(hex, head = 8, tail = 6) {
    if (!hex || typeof hex !== 'string') return '—';
    if (hex.length <= head + tail + 3) return hex;
    return `${hex.slice(0, head)}...${hex.slice(-tail)}`;
}
