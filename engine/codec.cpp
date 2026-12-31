// Made By Harsh Khatri (Harsh02709)
#include "codec.h"
#ifndef __wasm__
#include <bit>
#endif

namespace {
using Byte = unsigned char;
static_assert(sizeof(unsigned) == 4 && sizeof(unsigned short) == 2);

constexpr unsigned block_size = 1u << 20;
constexpr unsigned window = 1u << 16;
constexpr unsigned max_match = 1025;
constexpr unsigned symbols = 266; // 256 literals and 10 length classes
constexpr unsigned distances = 16;
constexpr unsigned max_bits = 15;
enum Mode : Byte { raw, runs, fixed, huffman };

Byte src[block_size + 1], dst[block_size + 1];

struct BitWriter {
    unsigned offset = 1, pending = 0, bits = 0;

    // Only used after counting the exact number of output bits.
    void put(unsigned value, unsigned width) {
        pending = (pending << width) | value;
        bits += width;
        while (bits >= 8) {
            bits -= 8;
            dst[offset++] = Byte(pending >> bits);
        }
    }
};

struct BitReader {
    unsigned end, offset = 1, pending = 0, bits = 0;
    bool valid = true;

    unsigned take(unsigned width) {
        while (bits < width) {
            if (offset >= end) {
                valid = false;
                return 0;
            }
            pending = (pending << 8) | src[offset++];
            bits += 8;
        }
        bits -= width;
        return (pending >> bits) & ((1u << width) - 1);
    }

    bool finished() const {
        return valid && offset == end && !(pending & ((1u << bits) - 1));
    }
};

// Keep only a representation smaller than the current best. A run is a
// positive base-128 byte count, least significant group first, then its byte.
unsigned encode_runs(unsigned n) {
    unsigned out = 1;
    for (unsigned pos = 0; pos < n;) {
        const unsigned start = pos++;
        while (pos < n && src[pos] == src[start]) ++pos;
        unsigned count = pos - start;
        do {
            if (out >= n) return n + 1;
            const unsigned low = count & 127;
            count >>= 7;
            dst[out++] = Byte(low | (count ? 128 : 0));
        } while (count);
        if (out >= n) return n + 1;
        dst[out++] = src[start];
    }
    dst[0] = runs;
    return out;
}

unsigned decode_runs(unsigned n, unsigned expected) {
    unsigned out = 0;
    for (unsigned pos = 1; pos < n;) {
        unsigned count = 0, shift = 0;
        Byte part;
        do {
            if (pos >= n || shift >= 21) return 0;
            part = src[pos++];
            count |= unsigned(part & 127) << shift;
            shift += 7;
        } while (part & 128);
        if (!part || pos == n || count > expected - out) return 0;
        const Byte value = src[pos++];
        for (unsigned i = 0; i < count; ++i) dst[out++] = value;
    }
    return out == expected ? out : 0;
}

struct Token {
    unsigned short value; // literal byte if distance is zero, otherwise length
    unsigned short distance;
};

Token tokens[block_size];
unsigned head[window], previous[window];

unsigned triple(unsigned pos) {
    return (unsigned(src[pos]) << 16) | (unsigned(src[pos + 1]) << 8) | src[pos + 2];
}

unsigned hash(unsigned key) {
    return (key * 2654435761u) >> 16;
}

// Each chain stores positions plus one. Slots can be reused after 65536
// insertions because older candidates have already left the window.
Token longest(unsigned pos, unsigned n, unsigned depth) {
    const unsigned limit = n - pos < max_match ? n - pos : max_match;
    Token best{src[pos], 0};
    if (limit < 3) return best;
    unsigned length = 2;
    unsigned link = head[hash(triple(pos))];
    while (link && depth--) {
        const unsigned candidate = link - 1;
        const unsigned distance = pos - candidate;
        if (distance >= window) break;
        if (src[candidate + length] == src[pos + length]) {
            unsigned k = 0;
            while (k < limit && src[candidate + k] == src[pos + k]) ++k;
            if (k > length) {
                best = {static_cast<unsigned short>(k), static_cast<unsigned short>(distance)};
                length = k;
                if (length == limit) break;
            }
        }
        link = previous[candidate & (window - 1)];
    }
    return best;
}

void remember(unsigned pos, unsigned n) {
    if (pos + 3 > n) return;
    const unsigned key = hash(triple(pos));
    previous[pos & (window - 1)] = head[key];
    head[key] = pos + 1;
}

unsigned parse(unsigned n, unsigned depth, bool lazy) {
    for (unsigned& h : head) h = 0;
    unsigned count = 0;
    for (unsigned pos = 0; pos < n;) {
        Token token = longest(pos, n, depth);
        remember(pos++, n);
        // A literal can expose a longer match starting one byte later.
        if (lazy && token.distance && token.value < 32) {
            const Token next = longest(pos, n, depth);
            if (next.distance && next.value > token.value + 1) token = {src[pos - 1], 0};
        }
        if (token.distance) {
            for (unsigned i = 1; i < token.value; ++i) remember(pos++, n);
        }
        tokens[count++] = token;
    }
    return count;
}

// Three 1 KiB regions, including the tail. Check the full triples even when
// their hashes collide. This is a cost heuristic, never a decoding decision.
unsigned sample(unsigned n) {
    for (unsigned& h : head) h = 0;
    unsigned hits = 0;
    for (unsigned i = 0; i < 3; ++i) {
        const unsigned start = i * (n - 1024) / 2;
        for (unsigned j = start; j < start + 1022; ++j) {
            const unsigned key = triple(j);
            unsigned& last = head[hash(key)];
            hits += last == key + 1;
            last = key + 1;
        }
    }
    return hits;
}

// Repeatedly join the lightest two roots. For these small alphabets a linear
// scan avoids heap storage and makes tie-breaking by node number explicit.
template<unsigned N>
void lengths(const unsigned (&freq)[N], Byte (&width)[N]) {
    unsigned weight[2 * N], parent[2 * N];
    for (unsigned i = 0; i < N; ++i) weight[i] = freq[i];
    for (;;) {
        for (unsigned i = 0; i < N; ++i) parent[i] = 0;
        unsigned end = N;
        for (;;) {
            unsigned a = end, b = end;
            for (unsigned i = 0; i < end; ++i) {
                if (!weight[i] || parent[i]) continue;
                if (a == end || weight[i] < weight[a]) {
                    b = a;
                    a = i;
                } else if (b == end || weight[i] < weight[b]) {
                    b = i;
                }
            }
            if (b == end) break;
            parent[a] = parent[b] = end;
            weight[end] = weight[a] + weight[b];
            parent[end++] = 0;
        }
        unsigned deepest = 0;
        for (unsigned i = 0; i < N; ++i) {
            unsigned d = 0;
            for (unsigned j = i; parent[j]; j = parent[j]) ++d;
            if (weight[i] && !d) d = 1;
            if (d > deepest) deepest = d;
            width[i] = Byte(d);
        }
        if (deepest <= max_bits) return;
        // Rounding upwards keeps all used symbols. Equal weights will fit
        // within ceil(log2(N)), so the retry loop always terminates.
        for (unsigned i = 0; i < N; ++i) weight[i] = (weight[i] + 1) / 2;
    }
}

template<unsigned N>
struct Codebook {
    Byte width[N];
    unsigned code[N], sorted[N];
    unsigned count[max_bits + 1], first[max_bits + 1], offset[max_bits + 1];
    unsigned longest_code;

    // At a given width, canonical codes occupy a contiguous range. Its
    // start is twice the end (exclusive) of the preceding range.
    bool init(bool allow_empty) {
        for (unsigned& c : count) c = 0;
        longest_code = 0;
        for (unsigned w : width) {
            if (w) ++count[w];
            if (w > longest_code) longest_code = w;
        }
        if (!longest_code) return allow_empty;
        unsigned start = 0, used = 0;
        for (unsigned w = 1; w <= longest_code; ++w) {
            first[w] = start;
            offset[w] = used;
            if (start + count[w] > (1u << w)) return false;
            for (unsigned i = 0; i < N; ++i) {
                if (width[i] != w) continue;
                code[i] = start++;
                sorted[used++] = i;
            }
            start <<= 1;
        }
        return used == 1 ? longest_code == 1 : start == (2u << longest_code);
    }

    void write(BitWriter& out, unsigned i) const {
        out.put(code[i], width[i]);
    }

    unsigned read(BitReader& in) const {
        unsigned prefix = 0;
        for (unsigned w = 1; w <= longest_code; ++w) {
            prefix = (prefix << 1) | in.take(1);
            const unsigned index = prefix - first[w];
            if (index < count[w]) return sorted[offset[w] + index];
        }
        return N; // invalid prefix
    }
};

unsigned slot(unsigned x) { // x > 0, encode the leading bit's index
#ifdef __wasm__
    return 31u - unsigned(__builtin_clz(x));
#else
    return std::bit_width(x) - 1u;
#endif
}

template<unsigned N>
unsigned cost(const unsigned (&freq)[N], const Codebook<N>& book) {
    unsigned bits = 4 * N;
    for (unsigned i = 0; i < N; ++i) bits += freq[i] * book.width[i];
    return bits;
}

unsigned encode_tokens(unsigned n, unsigned best) {
    unsigned freq[symbols], dist[distances];
    for (unsigned& f : freq) f = 0;
    for (unsigned& f : dist) f = 0;
    unsigned matches = 0, extras = 0;
    for (unsigned i = 0; i < n; ++i) {
        const auto t = tokens[i];
        if (t.distance) {
            const unsigned l = slot(t.value - 2), d = slot(t.distance);
            ++freq[256 + l];
            ++dist[d];
            ++matches;
            extras += l + d;
        } else {
            ++freq[t.value];
        }
    }

    Codebook<symbols> alphabet;
    Codebook<distances> distance;
    unsigned bits = 9 * n + 4 * matches + extras;
    Mode mode = fixed;
    constexpr unsigned header_bits = 4 * (symbols + distances);
    if (header_bits < bits && header_bits < 8 * (best - 1)) {
        lengths(freq, alphabet.width);
        lengths(dist, distance.width);
        const unsigned candidate = cost(freq, alphabet) + cost(dist, distance) + extras;
        if ((candidate + 7) / 8 < (bits + 7) / 8) {
            mode = huffman;
            bits = candidate;
        }
    }
    const unsigned size = 1 + (bits + 7) / 8;
    if (size >= best) return best;

    BitWriter out;
    if (mode == huffman) {
        if (!alphabet.init(false) || !distance.init(true)) return best;
        for (unsigned w : alphabet.width) out.put(w, 4);
        for (unsigned w : distance.width) out.put(w, 4);
    }
    dst[0] = mode;
    for (unsigned i = 0; i < n; ++i) {
        const auto t = tokens[i];
        const unsigned literal = t.distance ? 256 + slot(t.value - 2) : t.value;
        if (mode == huffman) alphabet.write(out, literal);
        else out.put(literal, 9);
        if (t.distance) {
            const unsigned l = literal - 256, d = slot(t.distance);
            out.put((t.value - 2) - (1u << l), l);
            if (mode == huffman) distance.write(out, d);
            else out.put(d, 4);
            out.put(t.distance - (1u << d), d);
        }
    }
    if (out.bits) out.put(0, 8 - out.bits);
    return size;
}

unsigned decode_tokens(unsigned n, unsigned expected) {
    const bool dynamic = src[0] == huffman;
    Codebook<symbols> alphabet;
    Codebook<distances> distance;
    BitReader in{n};
    if (dynamic) {
        for (Byte& w : alphabet.width) w = Byte(in.take(4));
        for (Byte& w : distance.width) w = Byte(in.take(4));
        if (!in.valid || !alphabet.init(false) || !distance.init(true)) return 0;
    }
    unsigned pos = 0;
    while (pos < expected) {
        const unsigned s = dynamic ? alphabet.read(in) : in.take(9);
        if (!in.valid || s >= symbols) return 0;
        if (s < 256) {
            dst[pos++] = Byte(s);
            continue;
        }
        const unsigned l = s - 256;
        const unsigned length = 2 + (1u << l) + in.take(l);
        const unsigned d = dynamic ? distance.read(in) : in.take(4);
        if (!in.valid || d >= distances) return 0;
        const unsigned back = (1u << d) + in.take(d);
        if (!in.valid || back > pos || length > expected - pos) return 0;
        // Forward copying permits a match to repeat its own output.
        for (unsigned i = 0; i < length; ++i, ++pos) dst[pos] = dst[pos - back];
    }
    return in.finished() ? pos : 0;
}
} // namespace

unsigned char* input_buffer() { return src; }
unsigned char* output_buffer() { return dst; }

unsigned encode(unsigned n, unsigned effort) {
    if (!n || n > block_size || effort > 4) return 0;
    unsigned best = encode_runs(n);
    if (best <= 5 && best < n + 1) return best;
    bool skip = n < 4;
    if ((effort == 0 || effort == 4) && n >= 8192) {
        const unsigned hits = sample(n);
        skip = hits <= 3;
        if (effort == 4) effort = hits < 460 ? 0 : (hits > 2150 ? 2 : 1);
    }
    if (!skip) {
        if (effort == 3) {
            best = encode_tokens(parse(n, 16, false), best);
            best = encode_tokens(parse(n, 64, false), best);
            best = encode_tokens(parse(n, 256, true), best);
        } else {
            const unsigned depth = effort == 0 ? 1 : (effort == 2 ? 64 : 16);
            best = encode_tokens(parse(n, depth, false), best);
        }
    }
    if (best == n + 1) {
        dst[0] = raw;
        for (unsigned i = 0; i < n; ++i) dst[i + 1] = src[i];
    }
    return best;
}

unsigned decode(unsigned n, unsigned expected) {
    if (!expected || expected > block_size || n < 2 || n > expected + 1) return 0;
    switch (src[0]) {
    case raw:
        if (n != expected + 1) return 0;
        for (unsigned i = 0; i < expected; ++i) dst[i] = src[i + 1];
        return expected;
    case runs:
        return decode_runs(n, expected);
    case fixed:
    case huffman:
        return decode_tokens(n, expected);
    default:
        return 0;
    }
}
