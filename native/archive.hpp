#pragma once
#include "paths.hpp"
#include <fstream>

namespace titan {
using std::uint32_t;

struct Block {
    uint64_t offset;
    uint32_t raw;
    uint32_t packed;
    uint32_t crc;
};

struct Record {
    Entry entry;
    std::vector<Block> blocks;
    uint32_t crc;
};

void pack(const std::vector<Source>& sources, const fs::path& target, unsigned effort);

void split_archive(const string& part_bytes, const fs::path& source, const fs::path& target);
void join_archive(const fs::path& directory, const fs::path& target);

class Archive {
    std::ifstream stream;
    std::vector<Record> records;
public:
    explicit Archive(const fs::path& file, Budget* batch = nullptr);
    void list() const;
    // Validate checksums, optionally writing to a fresh directory or
    // comparing the decoded bytes with the sources in their original order.
    double restore(const fs::path* destination = nullptr,
                   const std::vector<Source>* sources = nullptr);
};

} // namespace titan
