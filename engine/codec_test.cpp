#include "codec.h"
#include <algorithm>
#include <array>
#include <cstdlib>
#include <iostream>
#include <random>
#include <vector>

using Byte = unsigned char;
using Bytes = std::vector<Byte>;
constexpr unsigned limit = 1 << 20;

static void require(bool ok, int line) {
    if (!ok) {
        std::cerr << "Codec check failed on line " << line << '\n';
        std::exit(1);
    }
}
#define CHECK(expr) require((expr), __LINE__)

static Bytes compress(const Bytes& data, unsigned effort) {
    std::copy(data.begin(), data.end(), input_buffer());
    const unsigned n = encode(unsigned(data.size()), effort);
    CHECK(n && n <= data.size() + 1);
    return {output_buffer(), output_buffer() + n};
}

static void restore(const Bytes& packed, const Bytes& expected) {
    std::copy(packed.begin(), packed.end(), input_buffer());
    std::fill_n(output_buffer(), expected.size(), Byte{0xaa});
    CHECK(decode(unsigned(packed.size()), unsigned(expected.size())) == expected.size());
    CHECK(std::equal(expected.begin(), expected.end(), output_buffer()));
}

static void reject(const Bytes& packed, unsigned expected) {
    std::copy(packed.begin(), packed.end(), input_buffer());
    CHECK(!decode(unsigned(packed.size()), expected));
}

static void vectors() {
    const Bytes abc{'a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c'};
    const Bytes overlap{2, 0x30, 0x98, 0x8c, 0x70, 0x20, 0x60};
    restore({0, 255}, {255});
    restore({1, 0x80, 0x04, 42}, Bytes(512, 42));
    restore(overlap, abc);
    CHECK(compress(abc, 1) == overlap);

    // Construct canonical streams directly, independent of the match finder.
    // The size field, not an end marker, terminates the final literal.
    Bytes singleton(142 + 21);
    singleton[0] = 3;
    singleton[1 + 'A' / 2] = 1; // A is odd: low nibble
    restore(singleton, Bytes(168, 'A'));
    singleton[142] = 128;
    reject(singleton, 168); // a singleton tree only accepts zero
    singleton[142] = 0;
    singleton[1 + 'A' / 2] = 2;
    reject(singleton, 168); // incomplete
    singleton[1 + 'A' / 2] = 0;
    reject(singleton, 168); // empty alphabet
    singleton[1 + 'A' / 2] = 1;
    singleton[1 + 'B' / 2] = 0x11;
    reject(singleton, 168); // oversubscribed
    singleton[1 + 'B' / 2] = 0x10;
    std::fill(singleton.begin() + 142, singleton.end(), Byte{0x55});
    Bytes alternating(168);
    for (unsigned i = 0; i < 168; ++i) alternating[i] = Byte('A' + (i & 1));
    restore(singleton, alternating);

    reject({4, 0}, 1); // unknown tag
    reject({0, 2}, 2);
    reject({1, 0, 42}, 9);
    reject({1, 0x81, 0, 42}, 9);
    reject({1, 0x80, 0x80, 0x80, 42}, limit);
    reject({1, 12, 42}, 11);
    reject({1, 1, 42, 1}, 8);
    reject({2, 0x80, 0}, 9); // back-reference before any literal
    reject({2, 0xff, 0xff}, 9); // unknown symbol
    reject(overlap, 8); // match extends past end
    reject(overlap, 10);
    Bytes bad = overlap;
    bad.back() |= 1; // non-zero padding
    reject(bad, 9);
    bad.back() &= 0xfe;
    bad.push_back(0); // trailing byte
    reject(bad, 9);

    CHECK(!encode(0, 1));
    CHECK(!encode(limit + 1, 0));
    CHECK(!encode(1, 5));
    CHECK(!decode(0, 1));
    CHECK(!decode(1, 0));
    CHECK(!decode(2, limit + 1));
    CHECK(!decode(limit + 2, limit));
}

int main() {
    vectors();
    std::mt19937 random(123);
    std::array<bool, 4> seen{};
    constexpr unsigned sizes[] = {1, 2, 3, 4, 8, 127, 128, 1025, 8191, 8192,
                                  65535, 65536, 65537, limit - 1, limit};
    for (unsigned n : sizes) {
        for (unsigned kind = 0; kind < 4; ++kind) {
            Bytes data(n);
            for (unsigned i = 0; i < n; ++i) {
                if (kind == 1) data[i] = Byte(i);
                if (kind == 2) data[i] = Byte(random());
                if (kind == 3) data[i] = Byte(random() & 7);
            }
            std::array<unsigned, 5> lengths{};
            for (unsigned effort = 0; effort < lengths.size(); ++effort) {
                const Bytes packed = compress(data, effort);
                lengths[effort] = unsigned(packed.size());
                CHECK(packed[0] < seen.size());
                seen[packed[0]] = true;
                restore(packed, data);
                reject({packed.begin(), packed.end() - 1}, n);
            }
            CHECK(lengths[3] <= std::min(lengths[1], lengths[2]));
        }
    }
    CHECK(std::all_of(seen.begin(), seen.end(), [](bool ok) { return ok; }));

    for (unsigned trial = 0; trial < 500; ++trial) {
        Bytes data(1 + random() % 4096);
        const unsigned alphabet = 1 + random() % 256;
        for (Byte& b : data) b = Byte(random() % alphabet);
        const Bytes packed = compress(data, trial % 5);
        restore(packed, data);
        // Corruption may produce another valid stream. A decoder must either
        // reject it or restore exactly the declared number of bytes.
        for (unsigned j = 0; j < 6; ++j) {
            std::copy(packed.begin(), packed.end(), input_buffer());
            input_buffer()[random() % packed.size()] ^= Byte(1u << (random() % 8));
            const unsigned n = decode(unsigned(packed.size()), unsigned(data.size()));
            CHECK(!n || n == data.size());
        }
    }
    std::cout << "All codec vectors, modes and round trips passed\n";
}
