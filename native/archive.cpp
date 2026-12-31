#include "archive.hpp"
#include "codec.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <memory>
#include <set>
#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#endif

namespace titan {
namespace {
constexpr std::array<unsigned char, 8> header{'H','A','R','S','H',0x1a,1,0};
constexpr unsigned block_size = 1u << 20;
constexpr unsigned max_blocks = 1'000'000;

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

void read_exact(std::istream& stream, void* data, size_t len) {
    require(bool(stream.read(static_cast<char*>(data), len)), "Truncated or unreadable input");
}

void end_of_file(std::istream& stream) {
    require(stream.peek() == EOF && stream.eof() && !stream.bad(), "Extra bytes or read error");
}

// Even in a fresh staging directory, two distinct names can alias on disk.
// Exclusive creation protects earlier outputs against accidental truncation.
using Output = std::unique_ptr<std::FILE, int (*)(std::FILE*)>;
Output create_file(const fs::path& path) {
#ifdef _WIN32
    auto* f = _wfopen(path.c_str(), L"wbx");
#else
    auto* f = std::fopen(path.c_str(), "wbx");
#endif
    require(f, "Cannot create output file exclusively");
    return {f, std::fclose};
}

void finish_file(Output& file) {
    if (file) require(std::fclose(file.release()) == 0, "Cannot finish output file");
}

class Writer {
    Output stream;
    uint64_t position = 0;
public:
    CRC metadata;
    explicit Writer(const fs::path& file): stream(create_file(file)) {}

    void put(const void* data, size_t len, bool meta) {
        require(std::fwrite(data, 1, len, stream.get()) == len, "Cannot write archive");
        position += len;
        if (meta) metadata.add(data, len);
    }

    void number(uint64_t value, unsigned width, bool meta = true) {
        unsigned char bytes[8];
        for (unsigned i = 0; i < width; ++i) {
            bytes[i] = static_cast<unsigned char>(value);
            value >>= 8;
        }
        require(value == 0, "Field exceeds format limit");
        put(bytes, width, meta);
    }

    void finish(size_t count) {
        auto offset = position;
        number(255, 1, false);
        number(count, 4, false);
        number(metadata.value(), 4, false);
        number(offset, 8, false);
        finish_file(stream);
    }
};

class Reader {
    std::istream& stream;
public:
    CRC metadata;
    explicit Reader(std::istream& in): stream(in) {}

    uint64_t position() {
        std::streamoff position = stream.tellg();
        require(position >= 0, "Cannot read archive offset");
        return static_cast<uint64_t>(position);
    }

    uint64_t number(unsigned width, bool meta = true) {
        unsigned char bytes[8];
        read_exact(stream, bytes, width);
        if (meta) metadata.add(bytes, width);
        uint64_t value = 0;
        for (unsigned i = width; i > 0; --i) value = (value << 8) | bytes[i - 1];
        return value;
    }

    uint32_t word(bool meta = true) {
        return static_cast<uint32_t>(number(4, meta));
    }

    string path() {
        auto len = number(2);
        require(len && len <= 1024, "Invalid path length");
        string name(len, '\0');
        read_exact(stream, name.data(), len);
        metadata.add(name.data(), len);
        return name;
    }
};

// Only reuse directories created by this operation with this exact spelling.
// A filesystem alias must never merge two different names during extraction.
struct Destination {
    std::set<fs::path> folders;
    Output file{nullptr, std::fclose};

    void open(const fs::path& root, const Entry& entry) {
        auto name = local_path(entry.name);
        auto folder = root;
        for (const auto& part : (entry.directory ? name : name.parent_path())) {
            folder /= part;
            if (folders.insert(folder).second)
                require(fs::create_directory(folder), "Directory collision");
        }
        if (!entry.directory) file = create_file(root / name);
    }
};
} // namespace

void pack(const std::vector<Source>& sources, const fs::path& target, unsigned effort) {
    Writer out(target);
    out.put(header.data(), header.size(), false);
    for (const auto& source : sources) {
        auto& entry = source.entry;
        out.number(entry.directory ? 2 : 1, 1);
        out.number(entry.name.size(), 2);
        out.put(entry.name.data(), entry.name.size(), true);
        out.number(entry.size, 8);
        CRC file;
        if (!entry.directory) {
            std::ifstream input(source.file, std::ios::binary);
            require(bool(input), "Cannot open source file");
            for (auto left = entry.size; left;) {
                auto raw = static_cast<unsigned>(std::min<uint64_t>(left, block_size));
                read_exact(input, input_buffer(), raw);
                CRC block;
                block.add(input_buffer(), raw);
                file.add(input_buffer(), raw);
                auto packed = encode(raw, effort);
                require(packed && packed <= raw + 1, "Block encoding failed");
                out.number(raw, 4);
                out.number(packed, 4);
                out.number(block.value(), 4);
                out.put(output_buffer(), packed, false);
                left -= raw;
            }
            end_of_file(input);
        }
        out.number(file.value(), 4);
    }
    out.finish(sources.size());
}

Archive::Archive(const fs::path& file, Budget* batch) {
    // Opening a FIFO first can block indefinitely, even for a list operation.
    require(fs::is_regular_file(input_status(file)), "Expected a regular archive file");
    stream.open(file, std::ios::binary);
    require(bool(stream), "Cannot open archive");
    std::array<unsigned char, header.size()> signature{};
    read_exact(stream, signature.data(), signature.size());
    require(signature == header, "Expected a TinyTitan archive with supported version and flags");

    // First pass indexes the archive and validates names and budgets before
    // extraction. Each seek is bounded by a checked block length.
    Reader in(stream);
    Budget local;
    Budget& budget = batch ? *batch : local;
    Paths paths(budget);
    while (true) {
        auto offset = in.position();
        auto type = static_cast<unsigned char>(in.number(1, false));
        if (type == 255) {
            require(in.word(false) == records.size(), "Wrong entry count");
            require(in.word(false) == in.metadata.value(), "Metadata checksum mismatch");
            require(in.number(8, false) == offset, "Wrong footer offset");
            end_of_file(stream);
            stream.clear();
            return;
        }
        require(type == 1 || type == 2, "Unsupported entry type");
        in.metadata.add(&type, 1);
        Entry entry{in.path(), type == 2, in.number(8)};
        require(!entry.directory || !entry.size, "Directory contains data");
        paths.add(entry);
        Record record{entry, {}, 0};
        for (auto left = entry.size; left;) {
            require(++budget.blocks <= max_blocks, "Too many blocks");
            auto raw = in.word(), packed = in.word(), crc = in.word();
            require(raw && raw <= left && raw <= block_size && packed >= 2 && packed <= raw + 1,
                    "Invalid block length");
            record.blocks.push_back({in.position(), raw, packed, crc});
            stream.seekg(packed, std::ios::cur);
            left -= raw;
        }
        record.crc = in.word();
        require(entry.size || record.crc == 0, "Empty entry checksum mismatch");
        records.push_back(std::move(record));
    }
}

void Archive::list() const {
    for (const auto& record : records) {
        const auto& e = record.entry;
        string line = (e.directory ? "dir \t" : "file\t") + std::to_string(e.size) + '\t' + e.name;
#ifdef _WIN32
        // Keep redirected output in UTF-8. A console accepts UTF-16 directly,
        // without changing the code page of the parent terminal.
        HANDLE console = GetStdHandle(STD_OUTPUT_HANDLE);
        DWORD mode;
        if (GetConsoleMode(console, &mode)) {
            auto wide = local_path(line + "\r\n").native();
            DWORD written;
            require(WriteConsoleW(console, wide.data(), static_cast<DWORD>(wide.size()), &written,
                                  nullptr) && written == wide.size(), "Cannot print entry");
            continue;
        }
#endif
        std::cout << line << '\n';
    }
}

double Archive::restore(const fs::path* destination, const std::vector<Source>* sources) {
    using Clock = std::chrono::steady_clock;
    Clock::duration comparison{};
    Destination output;
    if (destination) require(fs::create_directory(*destination), "Cannot create output directory");
    if (sources) require(sources->size() == records.size(), "Entry count changed");
    for (size_t i = 0; i < records.size(); ++i) {
        const auto& record = records[i];
        std::ifstream original;
        if (sources) {
            auto start = Clock::now();
            const auto& source = sources->at(i);
            require(source.entry.name == record.entry.name &&
                    source.entry.directory == record.entry.directory &&
                    source.entry.size == record.entry.size, "Entry metadata changed");
            if (!source.entry.directory) {
                original.open(source.file, std::ios::binary);
                require(bool(original), "Cannot reopen source file");
            }
            comparison += Clock::now() - start;
        }
        if (destination) output.open(*destination, record.entry);
        CRC file;
        for (const auto& block : record.blocks) {
            stream.seekg(block.offset);
            read_exact(stream, input_buffer(), block.packed);
            require(decode(block.packed, block.raw) == block.raw, "Invalid block data");
            CRC check;
            check.add(output_buffer(), block.raw);
            require(check.value() == block.crc, "Block checksum mismatch");
            file.add(output_buffer(), block.raw);
            if (output.file)
                require(std::fwrite(output_buffer(), 1, block.raw, output.file.get()) == block.raw,
                        "Cannot write decoded data");
            if (sources) {
                auto start = Clock::now();
                read_exact(original, input_buffer(), block.raw);
                require(std::memcmp(input_buffer(), output_buffer(), block.raw) == 0,
                        "Decoded bytes differ from source");
                comparison += Clock::now() - start;
            }
        }
        require(record.crc == file.value(), "File checksum mismatch");
        if (original.is_open()) end_of_file(original);
        finish_file(output.file);
    }
    return std::chrono::duration<double>(comparison).count();
}
} // namespace titan
