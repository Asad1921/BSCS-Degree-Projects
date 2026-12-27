#include "sha256.h"
#include <cstring>

namespace merkleguard {

namespace {

// FIPS 180-4 SHA-256 initial 64 round constants (fractional parts of cube roots of first 64 primes)
static const uint32_t K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u,
    0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u,
    0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu,
    0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u,
    0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u,
    0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u,
    0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u,
    0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u,
    0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

inline uint32_t rotr(uint32_t x, uint32_t n) {
    return (x >> n) | (x << (32u - n));
}

inline uint32_t ch(uint32_t x, uint32_t y, uint32_t z) {
    return (x & y) ^ ((~x) & z);
}

inline uint32_t maj(uint32_t x, uint32_t y, uint32_t z) {
    return (x & y) ^ (x & z) ^ (y & z);
}

inline uint32_t bigSigma0(uint32_t x) {
    return rotr(x, 2u) ^ rotr(x, 13u) ^ rotr(x, 22u);
}

inline uint32_t bigSigma1(uint32_t x) {
    return rotr(x, 6u) ^ rotr(x, 11u) ^ rotr(x, 25u);
}

inline uint32_t smallSigma0(uint32_t x) {
    return rotr(x, 7u) ^ rotr(x, 18u) ^ (x >> 3u);
}

inline uint32_t smallSigma1(uint32_t x) {
    return rotr(x, 17u) ^ rotr(x, 19u) ^ (x >> 10u);
}

void sha256Transform(Sha256Context& ctx, const uint8_t block[64]) {
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
        w[i] = (static_cast<uint32_t>(block[i * 4]) << 24) |
               (static_cast<uint32_t>(block[i * 4 + 1]) << 16) |
               (static_cast<uint32_t>(block[i * 4 + 2]) << 8) |
               (static_cast<uint32_t>(block[i * 4 + 3]));
    }
    for (int i = 16; i < 64; ++i) {
        w[i] = smallSigma1(w[i - 2]) + w[i - 7] + smallSigma0(w[i - 15]) + w[i - 16];
    }

    uint32_t a = ctx.state[0];
    uint32_t b = ctx.state[1];
    uint32_t c = ctx.state[2];
    uint32_t d = ctx.state[3];
    uint32_t e = ctx.state[4];
    uint32_t f = ctx.state[5];
    uint32_t g = ctx.state[6];
    uint32_t h = ctx.state[7];

    for (int i = 0; i < 64; ++i) {
        uint32_t t1 = h + bigSigma1(e) + ch(e, f, g) + K[i] + w[i];
        uint32_t t2 = bigSigma0(a) + maj(a, b, c);
        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }

    ctx.state[0] += a;
    ctx.state[1] += b;
    ctx.state[2] += c;
    ctx.state[3] += d;
    ctx.state[4] += e;
    ctx.state[5] += f;
    ctx.state[6] += g;
    ctx.state[7] += h;
}

int hexCharToNibble(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

} // anonymous namespace

void sha256Init(Sha256Context& ctx) {
    // Initial hash values (fractional parts of square roots of first 8 primes)
    ctx.state[0] = 0x6a09e667u;
    ctx.state[1] = 0xbb67ae85u;
    ctx.state[2] = 0x3c6ef372u;
    ctx.state[3] = 0xa54ff53au;
    ctx.state[4] = 0x510e527fu;
    ctx.state[5] = 0x9b05688cu;
    ctx.state[6] = 0x1f83d9abu;
    ctx.state[7] = 0x5be0cd19u;
    ctx.bitCount = 0;
    ctx.bufferLen = 0;
    std::memset(ctx.buffer, 0, sizeof(ctx.buffer));
}

void sha256Update(Sha256Context& ctx, const uint8_t* data, size_t len) {
    if (len == 0 || data == nullptr) {
        return;
    }

    ctx.bitCount += static_cast<uint64_t>(len) * 8ULL;
    size_t offset = 0;

    if (ctx.bufferLen > 0) {
        size_t space = 64 - ctx.bufferLen;
        size_t toCopy = (len < space) ? len : space;
        std::memcpy(ctx.buffer + ctx.bufferLen, data, toCopy);
        ctx.bufferLen += toCopy;
        offset += toCopy;

        if (ctx.bufferLen == 64) {
            sha256Transform(ctx, ctx.buffer);
            ctx.bufferLen = 0;
        }
    }

    while (offset + 64 <= len) {
        sha256Transform(ctx, data + offset);
        offset += 64;
    }

    if (offset < len) {
        size_t rem = len - offset;
        std::memcpy(ctx.buffer, data + offset, rem);
        ctx.bufferLen = rem;
    }
}

void sha256Final(Sha256Context& ctx, uint8_t outDigest[SHA256_DIGEST_SIZE]) {
    // Append 0x80 bit-marker
    ctx.buffer[ctx.bufferLen++] = 0x80u;

    if (ctx.bufferLen > 56) {
        while (ctx.bufferLen < 64) {
            ctx.buffer[ctx.bufferLen++] = 0x00u;
        }
        sha256Transform(ctx, ctx.buffer);
        ctx.bufferLen = 0;
    }

    while (ctx.bufferLen < 56) {
        ctx.buffer[ctx.bufferLen++] = 0x00u;
    }

    // Append 64-bit big-endian message length in bits
    for (int i = 0; i < 8; ++i) {
        ctx.buffer[56 + i] = static_cast<uint8_t>((ctx.bitCount >> ((7 - i) * 8)) & 0xffu);
    }
    sha256Transform(ctx, ctx.buffer);

    for (int i = 0; i < 8; ++i) {
        outDigest[i * 4]     = static_cast<uint8_t>((ctx.state[i] >> 24) & 0xffu);
        outDigest[i * 4 + 1] = static_cast<uint8_t>((ctx.state[i] >> 16) & 0xffu);
        outDigest[i * 4 + 2] = static_cast<uint8_t>((ctx.state[i] >> 8) & 0xffu);
        outDigest[i * 4 + 3] = static_cast<uint8_t>(ctx.state[i] & 0xffu);
    }
}

void sha256Compute(const uint8_t* data, size_t len, uint8_t outDigest[SHA256_DIGEST_SIZE]) {
    Sha256Context ctx;
    sha256Init(ctx);
    sha256Update(ctx, data, len);
    sha256Final(ctx, outDigest);
}

void sha256HashLeaf(const uint8_t* blockData, size_t blockLen, uint8_t outDigest[SHA256_DIGEST_SIZE]) {
    // Domain separation: H(0x00 || blockBytes)
    Sha256Context ctx;
    sha256Init(ctx);
    const uint8_t prefix = LEAF_DOMAIN_PREFIX;
    sha256Update(ctx, &prefix, 1);
    if (blockData != nullptr && blockLen > 0) {
        sha256Update(ctx, blockData, blockLen);
    }
    sha256Final(ctx, outDigest);
}

void sha256HashInternal(
    const uint8_t leftDigest[SHA256_DIGEST_SIZE],
    const uint8_t rightDigest[SHA256_DIGEST_SIZE],
    uint8_t outDigest[SHA256_DIGEST_SIZE]
) {
    // Domain separation: H(0x01 || left32 || right32) over raw 32-byte digests
    uint8_t buffer[1 + SHA256_DIGEST_SIZE * 2];
    buffer[0] = INTERNAL_DOMAIN_PREFIX;
    std::memcpy(buffer + 1, leftDigest, SHA256_DIGEST_SIZE);
    std::memcpy(buffer + 1 + SHA256_DIGEST_SIZE, rightDigest, SHA256_DIGEST_SIZE);
    sha256Compute(buffer, sizeof(buffer), outDigest);
}

void digestToHex(const uint8_t digest[SHA256_DIGEST_SIZE], char outHex[SHA256_HEX_LENGTH + 1]) {
    static const char HEX_DIGITS[] = "0123456789abcdef";
    for (size_t i = 0; i < SHA256_DIGEST_SIZE; ++i) {
        outHex[i * 2]     = HEX_DIGITS[(digest[i] >> 4) & 0x0fu];
        outHex[i * 2 + 1] = HEX_DIGITS[digest[i] & 0x0fu];
    }
    outHex[SHA256_HEX_LENGTH] = '\0';
}

bool hexToDigest(const char* hexStr, uint8_t outDigest[SHA256_DIGEST_SIZE]) {
    if (hexStr == nullptr || std::strlen(hexStr) != SHA256_HEX_LENGTH) {
        return false;
    }
    for (size_t i = 0; i < SHA256_DIGEST_SIZE; ++i) {
        int hi = hexCharToNibble(hexStr[i * 2]);
        int lo = hexCharToNibble(hexStr[i * 2 + 1]);
        if (hi < 0 || lo < 0) {
            return false;
        }
        outDigest[i] = static_cast<uint8_t>((hi << 4) | lo);
    }
    return true;
}

bool digestsEqual(const uint8_t a[SHA256_DIGEST_SIZE], const uint8_t b[SHA256_DIGEST_SIZE]) {
    return std::memcmp(a, b, SHA256_DIGEST_SIZE) == 0;
}

} // namespace merkleguard
