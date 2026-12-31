#include "paths.hpp"

#include <algorithm>
#include <cerrno>
#include <cstdio>
#include <random>
#include <unicode/normalizer2.h>
#include <unicode/utf8.h>

#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#else
#include <sys/stat.h>
#ifdef __linux__
#include <fcntl.h>
#endif
#endif

namespace titan {
namespace {

bool reserved(string name) {
    name.resize(std::min(name.size(), name.find('.')));
    while (!name.empty() && name.back() == ' ') name.pop_back();
    if (name == "con" || name == "prn" || name == "aux" || name == "nul" ||
        name == "conin$" || name == "conout$" || name == "clock$") return true;
    if (!name.starts_with("com") && !name.starts_with("lpt")) return false;
    auto suffix = name.substr(3);
    return (suffix.size() == 1 && suffix[0] >= '0' && suffix[0] <= '9') ||
           suffix == "¹" || suffix == "²" || suffix == "³";
}

string key(const string& component) {
    require(!component.empty() && component.size() <= 255 &&
            component.back() != '.' && component.back() != ' ' &&
            component.find_first_of("\\:*?\"<>|") == string::npos, "Unsafe name");
    const auto* bytes = reinterpret_cast<const uint8_t*>(component.data());
    const int length = static_cast<int>(component.size());
    for (int i = 0; i < length;) {
        UChar32 c;
        U8_NEXT(bytes, i, length, c);
        require(c >= 32 && (c < 127 || c > 159) &&
                !u_hasBinaryProperty(c, UCHAR_BIDI_CONTROL), "Invalid UTF-8 or control character");
    }

    UErrorCode status = U_ZERO_ERROR;
    auto* nfc = icu::Normalizer2::getNFCInstance(status);
    require(U_SUCCESS(status), "Unicode data unavailable");
    auto folded = icu::UnicodeString::fromUTF8(component);
    folded.foldCase();
    auto normalized = nfc->normalize(folded, status);
    require(U_SUCCESS(status), "Invalid Unicode");
    string result;
    normalized.toUTF8String(result);
    require(!reserved(result), "Reserved device name");
    return result;
}

void scan(const fs::path& path, const string& name, Paths& paths, std::vector<Source>& out) {
    bool directory = fs::is_directory(input_status(path));
    Entry entry{name, directory, directory ? 0 : fs::file_size(path)};
    paths.add(entry);
    out.push_back({entry, path});
    if (directory) {
        for (const auto& child : fs::directory_iterator(path)) {
            scan(child.path(), name + "/" + basename(child.path()), paths, out);
        }
    }
}
} // namespace

string basename(const fs::path& path) {
    auto bytes = path.filename().u8string();
    return {bytes.begin(), bytes.end()};
}

fs::file_status input_status(const fs::path& path) {
    auto status = fs::symlink_status(path);
    require(fs::is_directory(status) || fs::is_regular_file(status),
            "Expected regular file or folder, no links");
#ifdef _WIN32
    require((GetFileAttributesW(path.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT) == 0,
            "Reparse points are unsupported");
#endif
    return status;
}

void Paths::add(const Entry& entry) {
    require(++budget.entries <= max_entries, "Too many entries");
    require(entry.size <= max_total - budget.total, "Decoded data exceeds 16 GiB");
    budget.total += entry.size;
    require(entry.name.size() <= 1024, "Path exceeds 1024 bytes");
    Node* node = &root;
    size_t start = 0;
    for (int depth = 1; ; ++depth) {
        require(depth <= 64, "Path exceeds 64 components");
        auto end = entry.name.find('/', start);
        string part = entry.name.substr(start, end - start);
        auto [child, inserted] = node->children.try_emplace(key(part), Node{part, Kind::parent, {}});
        node = &child->second;
        if (inserted) require(++budget.nodes <= 50000, "Too many paths");
        require(node->original == part, "Case or Unicode path collision");
        if (end == string::npos) {
            require(node->kind == Kind::parent && (entry.directory || node->children.empty()),
                    "Duplicate or conflicting entry");
            node->kind = entry.directory ? Kind::folder : Kind::file;
            return;
        }
        require(node->kind != Kind::file, "File used as a directory");
        start = end + 1;
    }
}

std::vector<Source> collect(const std::vector<fs::path>& inputs, Budget* batch) {
    std::vector<Source> result;
    Budget local;
    Paths paths(batch ? *batch : local);
    for (auto path : inputs) {
        while (!path.has_filename() && path.has_relative_path()) path = path.parent_path();
        scan(path, basename(path), paths, result);
    }
    std::sort(result.begin(), result.end(), [](auto& a, auto& b) {
        return a.entry.name < b.entry.name;
    });
    return result;
}

fs::path local_path(const string& utf8) {
    return std::u8string(utf8.begin(), utf8.end());
}

Stage::Stage(const fs::path& parent) {
    std::random_device random;
    for (int i = 0; i < 8; ++i) {
        root = parent / (".tinytitan-" + std::to_string(random()));
#ifdef _WIN32
        if (CreateDirectoryW(root.c_str(), nullptr)) return;
        if (GetLastError() != ERROR_ALREADY_EXISTS) break;
#else
        if (::mkdir(root.c_str(), 0700) == 0) return;
        if (errno != EEXIST) break;
#endif
    }
    throw std::runtime_error("Cannot create temporary directory");
}

Stage::~Stage() {
    std::error_code error;
    fs::remove_all(root, error);
    if (error) std::fputs("Could not remove all temporary data\n", stderr);
}

void Stage::publish(const fs::path& target) {
#ifdef _WIN32
    bool ok = MoveFileW(data().c_str(), target.c_str());
#elif defined(__linux__)
    bool ok = renameat2(AT_FDCWD, data().c_str(), AT_FDCWD, target.c_str(), RENAME_NOREPLACE) == 0;
#elif defined(__APPLE__)
    bool ok = renamex_np(data().c_str(), target.c_str(), RENAME_EXCL) == 0;
#else
    bool ok = false;
#endif
    require(ok, "Cannot publish output safely. Choose a new path on a supported filesystem");
}
} // namespace titan
