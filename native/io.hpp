#pragma once
#include "paths.hpp"

#include <array>
#include <cstdio>
#include <istream>
#include <memory>

namespace titan {
using std::uint32_t;

class CRC {
    uint32_t state = 0xffffffff;
public:
    void add(const void* data, size_t count) {
        static constexpr auto table = [] {
            std::array<uint32_t, 256> lookup{};
            for (uint32_t i = 0; i < 256; ++i) {
                uint32_t c = i;
                for (int j = 0; j < 8; ++j)
                    c = (c >> 1) ^ (c & 1 ? 0xedb88320u : 0);
                lookup[i] = c;
            }
            return lookup;
        }();
        auto* bytes = static_cast<const unsigned char*>(data);
        for (size_t i = 0; i < count; ++i)
            state = (state >> 8) ^ table[(state ^ bytes[i]) & 255];
    }

    uint32_t value() const { return ~state; }
};

inline void read_exact(std::istream& stream, void* data, size_t len) {
    require(bool(stream.read(static_cast<char*>(data), len)), "Truncated or unreadable input");
}

inline void end_of_file(std::istream& stream) {
    require(stream.peek() == EOF && stream.eof() && !stream.bad(), "Extra bytes or read error");
}

// Even in a fresh staging directory, two distinct names can alias on disk.
// Exclusive creation protects earlier outputs against accidental truncation.
using Output = std::unique_ptr<std::FILE, int (*)(std::FILE*)>;
inline Output create_file(const fs::path& path) {
#ifdef _WIN32
    auto* f = _wfopen(path.c_str(), L"wbx");
#else
    auto* f = std::fopen(path.c_str(), "wbx");
#endif
    require(f, "Cannot create output file exclusively");
    return {f, std::fclose};
}

inline void finish_file(Output& file) {
    if (file) require(std::fclose(file.release()) == 0, "Cannot finish output file");
}

} // namespace titan
