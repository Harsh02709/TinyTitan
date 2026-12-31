#include "archive.hpp"
#include "io.hpp"

#include <algorithm>
#include <charconv>
#include <cstring>
#include <iostream>
#include <set>
#include <string_view>

namespace titan {
namespace {
using std::string_view;
constexpr auto manifest = "volumes.txt";
constexpr string_view signature = "TTVOLUMES\t1\t";
constexpr size_t max_parts = 4096;
constexpr size_t buffer_size = 256 * 1024;
// The v1 reader allows 16 GiB decoded, 1M blocks (up to 13 extra bytes
// each) and 10,000 entries (up to 1,039 bytes each) plus header/footer.
constexpr uint64_t max_archive = max_total + (32ull << 20);

uint64_t decimal(string_view text) {
    require(!text.empty() && (text.size() == 1 || text.front() != '0'), "Invalid decimal field");
    uint64_t value = 0;
    auto end = text.data() + text.size();
    auto result = std::from_chars(text.data(), end, value);
    require(result.ec == std::errc{} && result.ptr == end, "Invalid decimal field");
    return value;
}

string part_name(size_t i) {
    auto number = std::to_string(i + 1);
    return "part-" + string(4 - number.size(), '0') + number;
}

struct Layout {
    uint64_t total, width;
    size_t count;
    Layout(uint64_t bytes, uint64_t part_size): total(bytes), width(part_size) {
        require(total >= 25 && total <= max_archive, "Unsupported archive size");
        require(width > 0 && width <= UINT32_MAX, "Part size must be 1 to 4294967295 bytes");
        auto parts = 1 + (total - 1) / width;
        require(parts <= max_parts, "More than 4096 parts. Choose a larger part size");
        count = static_cast<size_t>(parts);
    }
    uint64_t length(size_t i) const { return std::min(width, total - i * width); }
};

uint64_t regular_size(const fs::path& file) {
    require(fs::is_regular_file(input_status(file)), "Expected a regular file");
    return fs::file_size(file);
}

string read_manifest(const fs::path& directory) {
    auto path = directory / manifest;
    auto length = regular_size(path);
    require(length && length <= 65536, "Invalid volume manifest size");
    string text(static_cast<size_t>(length), '\0');
    std::ifstream in(path, std::ios::binary);
    read_exact(in, text.data(), text.size());
    end_of_file(in);
    return text;
}

uint64_t field(string_view& text, char separator) {
    auto end = text.find(separator);
    require(end != string_view::npos, "Incomplete volume manifest");
    auto value = decimal(text.substr(0, end));
    text.remove_prefix(end + 1);
    return value;
}

// Never interpret manifest bytes as paths. Check all parts before writing.
Layout inspect(const fs::path& directory, std::vector<uint32_t>& checksums) {
    require(fs::is_directory(input_status(directory)), "Expected a folder of volumes");
    auto contents = read_manifest(directory);
    string_view text(contents);
    require(text.starts_with(signature), "Unsupported volume manifest");
    text.remove_prefix(signature.size());
    auto total = field(text, '\t');
    Layout layout(total, field(text, '\n'));
    std::set<string> expected{manifest};
    for (size_t i = 0; i < layout.count; ++i) {
        auto crc = field(text, '\n');
        require(crc <= UINT32_MAX, "Invalid volume checksum");
        checksums.push_back(static_cast<uint32_t>(crc));
        auto name = part_name(i);
        expected.insert(name);
        require(regular_size(directory / name) == layout.length(i), "Incorrect volume length");
    }
    require(text.empty(), "Unexpected volume metadata");
    for (const auto& file : fs::directory_iterator(directory))
        require(expected.erase(basename(file.path())) == 1, "Unexpected file in volume folder");
    require(expected.empty(), "Missing volume file");
    return layout;
}

uint32_t copy_part(std::istream& input, Output& output, uint64_t left, std::vector<char>& buffer) {
    CRC crc;
    while (left) {
        auto size = static_cast<size_t>(std::min<uint64_t>(buffer.size(), left));
        read_exact(input, buffer.data(), size);
        crc.add(buffer.data(), size);
        require(std::fwrite(buffer.data(), 1, size, output.get()) == size, "Cannot save volume data");
        left -= size;
    }
    return crc.value();
}

// Compare the closed output with its inputs. Part boundaries have no
// relationship to headers, paths or compressed blocks inside the archive.
void compare(const Layout& layout, const fs::path& archive, const fs::path& directory) {
    std::ifstream whole(archive, std::ios::binary);
    std::vector<char> a(buffer_size), b(buffer_size);
    for (size_t i = 0; i < layout.count; ++i) {
        std::ifstream part(directory / part_name(i), std::ios::binary);
        for (auto left = layout.length(i); left;) {
            auto n = static_cast<size_t>(std::min<uint64_t>(buffer_size, left));
            read_exact(whole, a.data(), n);
            read_exact(part, b.data(), n);
            require(std::memcmp(a.data(), b.data(), n) == 0, "Volume bytes differ from the archive");
            left -= n;
        }
        end_of_file(part);
    }
    end_of_file(whole);
}
} // namespace

void split_archive(const string& part_bytes, const fs::path& source, const fs::path& target) {
    Layout layout(regular_size(source), decimal(part_bytes));
    // Reject unsupported metadata up front. Validate all payloads from a
    // fresh read after writing the parts, before comparing their bytes.
    Archive{source};
    Stage stage(target.parent_path());
    auto directory = stage.data();
    require(fs::create_directory(directory), "Cannot create volume folder");
    string text = string(signature) + std::to_string(layout.total) + "\t" + part_bytes + "\n";
    std::vector<char> buffer(buffer_size);
    std::ifstream in(source, std::ios::binary);
    for (size_t i = 0; i < layout.count; ++i) {
        auto out = create_file(directory / part_name(i));
        auto crc = copy_part(in, out, layout.length(i), buffer);
        finish_file(out);
        text += std::to_string(crc) + "\n";
    }
    end_of_file(in);
    auto index = create_file(directory / manifest);
    require(std::fwrite(text.data(), 1, text.size(), index.get()) == text.size(), "Cannot save volume manifest");
    finish_file(index);
    require(read_manifest(directory) == text, "Saved volume manifest differs");
    Archive(source).restore();
    compare(layout, source, directory);
    stage.publish(target);
    std::cout << layout.count << " parts verified against the archive\n";
}

void join_archive(const fs::path& input, const fs::path& target) {
    // A trailing separator or '/.' can cause a status check to follow a link.
    auto directory = input;
    while (directory.has_relative_path() && (!directory.has_filename() ||
           (directory.filename() == "." && directory.has_parent_path())))
        directory = directory.parent_path();
    std::vector<uint32_t> checksums;
    auto layout = inspect(directory, checksums);
    const auto parent = target.has_parent_path() ? target.parent_path() : fs::path(".");
    require(!fs::equivalent(directory, parent), "Save the archive outside the volume folder");
    Stage stage(target.parent_path());
    auto out = create_file(stage.data());
    std::vector<char> buffer(buffer_size);
    for (size_t i = 0; i < layout.count; ++i) {
        std::ifstream part(directory / part_name(i), std::ios::binary);
        auto crc = copy_part(part, out, layout.length(i), buffer);
        end_of_file(part);
        if (crc != checksums[i]) throw std::runtime_error("Checksum mismatch in " + part_name(i));
    }
    finish_file(out);
    compare(layout, stage.data(), directory);
    Archive(stage.data()).restore();
    stage.publish(target);
    std::cout << layout.count << " parts joined and verified. Archive checksums passed\n";
}
} // namespace titan
