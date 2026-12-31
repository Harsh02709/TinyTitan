#pragma once

#include <cstdint>
#include <filesystem>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>

namespace titan {
namespace fs = std::filesystem;
using std::string;
using std::uint64_t;
constexpr size_t max_entries = 10'000;
constexpr uint64_t max_total = 16ull << 30;

inline void require(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
}

struct Entry {
    string name;
    bool directory;
    uint64_t size;
};

// Insert both implicit and explicit directories. No file can be a parent.
class Paths {
    enum class Kind { parent, folder, file };
    struct Node {
        string original;
        Kind kind;
        std::map<string, Node> children;
    };
    Node root{"", Kind::folder, {}};
    size_t nodes = 0, entries = 0;
    uint64_t total = 0;
public:
    void add(const Entry& entry);
};

struct Source {
    Entry entry;
    fs::path file;
};

std::vector<Source> collect(const std::vector<fs::path>& inputs);
fs::path local_path(const string& utf8);

// Work in a new private sibling directory. Only a completed result can
// be published, using a rename that fails if the destination exists.
class Stage {
    fs::path root;
public:
    explicit Stage(const fs::path& parent);
    Stage(const Stage&) = delete;
    Stage& operator=(const Stage&) = delete;
    ~Stage();
    fs::path data() const { return root / "payload"; }
    void publish(const fs::path& target);
};

} // namespace titan
