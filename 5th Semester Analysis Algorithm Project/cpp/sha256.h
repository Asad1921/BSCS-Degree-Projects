#ifndef MERKLEGUARD_SHA256_H
#define MERKLEGUARD_SHA256_H

#include <cstddef>
#include <cstdint>

namespace merkleguard {

static const size_t SHA256_DIGEST_SIZE = 32;
static const size_t SHA256_HEX_LENGTH = 64;
static const uint8_t LEAF_DOMAIN_PREFIX = 0x00;
static const uint8_t INTERNAL_DOMAIN_PREFIX = 0x01;

/**
 * Self-contained FIPS 180-4 SHA-256 context.
 * Uses only standard C++17 fixed-width integer types and manual byte buffers.
 */
struct Sha256Context {
    uint32_t state[8];
    uint64_t bitCount;
    uint8_t buffer[64];
    size_t bufferLen;
};

void sha256Init(Sha256Context& ctx);
void sha256Update(Sha256Context& ctx, const uint8_t* data, size_t len);
void sha256Final(Sha256Context& ctx, uint8_t outDigest[SHA256_DIGEST_SIZE]);

/**
 * Computes raw 32-byte SHA-256 digest of an arbitrary byte array.
 * Time Complexity: O(M) where M = len bytes.
 * Space Complexity: O(1) fixed internal state.
 */
void sha256Compute(const uint8_t* data, size_t len, uint8_t outDigest[SHA256_DIGEST_SIZE]);

/**
 * Computes domain-separated Merkle leaf hash: H(0x00 || blockBytes).
 */
void sha256HashLeaf(const uint8_t* blockData, size_t blockLen, uint8_t outDigest[SHA256_DIGEST_SIZE]);

/**
 * Computes domain-separated Merkle internal hash: H(0x01 || left32 || right32).
 * Operates strictly on raw 32-byte digests (65 bytes hashed total).
 */
void sha256HashInternal(
    const uint8_t leftDigest[SHA256_DIGEST_SIZE],
    const uint8_t rightDigest[SHA256_DIGEST_SIZE],
    uint8_t outDigest[SHA256_DIGEST_SIZE]
);

/**
 * Converts a 32-byte digest into a null-terminated 64-char lowercase hex string.
 */
void digestToHex(const uint8_t digest[SHA256_DIGEST_SIZE], char outHex[SHA256_HEX_LENGTH + 1]);

/**
 * Parses a 64-char hex string into a 32-byte digest. Returns false on invalid input.
 */
bool hexToDigest(const char* hexStr, uint8_t outDigest[SHA256_DIGEST_SIZE]);

/**
 * Constant-length comparison of two 32-byte digests.
 */
bool digestsEqual(const uint8_t a[SHA256_DIGEST_SIZE], const uint8_t b[SHA256_DIGEST_SIZE]);

} // namespace merkleguard

#endif // MERKLEGUARD_SHA256_H
