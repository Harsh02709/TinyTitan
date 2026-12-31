// Made By Harsh Khatri (Harsh02709)
#include "archive.hpp"

#include <array>
#include <chrono>
#include <iomanip>
#include <iostream>
#ifndef _WIN32
#include <sys/stat.h>
#endif

namespace titan {
namespace {
using Clock = std::chrono::steady_clock;
using Seconds = std::chrono::duration<double>;

constexpr const char* usage = R"(Usage:
  tinytitan compress [--preset NAME] output.harsh input...
  tinytitan batch-compress [--preset NAME] new-folder input...
  tinytitan split PART_BYTES archive.harsh new-folder
  tinytitan join parts-folder new.harsh
  tinytitan list archive.harsh
  tinytitan test archive.harsh...
  tinytitan extract archive.harsh new-folder
  tinytitan batch-extract new-folder archive.harsh...
  tinytitan benchmark [--preset NAME] input...
  tinytitan version
Presets: fast, balanced (default), maximum, ultra, automatic
)";

void fresh_target(const fs::path& target) {
    require(target.has_filename() && !fs::exists(fs::symlink_status(target)),
            "Choose a new output path");
}

// Scan before staging, in case the output parent is inside a source tree.
// Publish one completed directory so a failed item leaves no partial batch.
void batch(const fs::path& target, const std::vector<fs::path>& inputs,
           bool creating, unsigned effort = 1) {
    fresh_target(target);
    require(inputs.size() <= max_entries, "Too many inputs");
    Budget budget, output_names;
    Paths names(output_names);
    struct Job {
        fs::path output;
        std::vector<Source> sources;
    };
    std::vector<Job> jobs;
    for (const auto& input : inputs) {
        Job job;
        string name;
        if (creating) {
            job.sources = collect({input}, &budget);
            // The root sorts before all its descendants.
            name = job.sources.front().entry.name + ".harsh";
        } else {
            name = basename(input);
            if (name.ends_with(".harsh")) name.resize(name.size() - 6);
        }
        names.add({name, !creating, 0});
        job.output = local_path(name);
        jobs.push_back(std::move(job));
    }

    Stage stage(target.parent_path());
    require(fs::create_directory(stage.data()), "Cannot create batch directory");
    for (size_t i = 0; i < jobs.size(); ++i) {
        auto path = stage.data() / jobs[i].output;
        if (creating) {
            pack(jobs[i].sources, path, effort);
            Archive(path).restore(nullptr, &jobs[i].sources);
        } else {
            Archive(inputs[i], &budget).restore(&path);
        }
    }
    stage.publish(target);
    std::cout << jobs.size() << " archives, " << budget.total << " decoded bytes\n"
              << (creating ? "Verified against originals\n" : "Extracted. Archive checksums passed\n");
}

void compress(const std::vector<fs::path>& args) {
    bool benchmark = args[0] == "benchmark";
    constexpr std::array presets{"fast", "balanced", "maximum", "ultra", "automatic"};
    unsigned effort = 1;
    auto first = args.begin() + 1;
    if (first != args.end() && *first == "--preset") {
        require(++first != args.end(), usage);
        for (effort = 0; effort < presets.size() && *first != presets[effort]; ++effort) {}
        if (*first == "auto") effort = 4;
        require(effort < presets.size(), "Unknown preset");
        ++first;
    }
    require(args.end() - first >= (benchmark ? 1 : 2), usage);
    if (effort == 3) std::cerr << "Ultra may use more time and memory\n";
    if (args[0] == "batch-compress") {
        batch(*first, {first + 1, args.end()}, true, effort);
        return;
    }
    fs::path target;
    if (!benchmark) {
        target = *first++;
        fresh_target(target);
    }
    auto start = Clock::now();
    auto sources = collect({first, args.end()});
    uint64_t raw = 0;
    for (const auto& item : sources) raw += item.entry.size;
    Stage stage(benchmark ? fs::temp_directory_path() : target.parent_path());
    auto prepared = Clock::now();
    pack(sources, stage.data(), effort);
    auto encoded = Clock::now();
    auto packed = fs::file_size(stage.data());
    double verify = Archive(stage.data()).restore(nullptr, &sources);
    auto end = Clock::now();
    if (!benchmark) stage.publish(target);
    std::cout << "Verified against originals\n"
              << raw << " input bytes, " << packed << " archive bytes\n";
    if (!benchmark) return;
    double encode = Seconds(encoded - prepared).count();
    double decode = Seconds(end - encoded).count() - verify;
    auto speed = [raw](double seconds) { return seconds > 0 ? raw / 1e6 / seconds : 0; };
    std::cout << std::fixed << std::setprecision(6)
              << "TinyTitan / " << presets[effort] << " / 1 round\n"
              << (raw >= packed ? raw - packed : packed - raw)
              << (raw >= packed ? " bytes saved" : " bytes added");
    if (raw) std::cout << " (" << (100.0 * packed / raw - 100.0) << "% change)";
    std::cout << "\nPreparation: " << Seconds(prepared - start).count() << " s\n"
              << "Compress: " << encode << " s, " << speed(encode) << " MB/s\n"
              << "Decode and checksum: " << decode << " s, " << speed(decode) << " MB/s\n"
              << "Compare: " << verify << " s\n"
              << "Total: " << Seconds(end - start).count() << " s\n";
}

void run(const std::vector<fs::path>& args) {
    require(!args.empty(), usage);
    auto& verb = args[0];
    if (verb == "--help" && args.size() == 1) {
        std::cout << usage;
    } else if ((verb == "version" || verb == "--version") && args.size() == 1) {
        std::cout << "TinyTitan 0.1.0\nMade By Harsh Khatri (Harsh02709)\n"
                     "https://github.com/Harsh02709\n";
    } else if (verb == "compress" || verb == "benchmark" || verb == "batch-compress") {
        compress(args);
    } else if (verb == "split" && args.size() == 4) {
        fresh_target(args[3]);
        split_archive(args[1].string(), args[2], args[3]);
    } else if (verb == "join" && args.size() == 3) {
        fresh_target(args[2]);
        join_archive(args[1], args[2]);
    } else if (verb == "list" && args.size() == 2) {
        Archive(args[1]).list();
    } else if (verb == "test" && args.size() >= 2) {
        Budget budget;
        for (size_t i = 1; i < args.size(); ++i) Archive(args[i], &budget).restore();
        std::cout << "Archive checksums passed\n";
    } else if (verb == "batch-extract" && args.size() >= 3) {
        batch(args[1], {args.begin() + 2, args.end()}, false);
    } else if (verb == "extract" && args.size() == 3) {
        fresh_target(args[2]);
        Archive input(args[1]);
        Stage stage(args[2].parent_path());
        auto path = stage.data();
        input.restore(&path);
        stage.publish(args[2]);
        std::cout << "Extracted. Archive checksums passed\n";
    } else {
        throw std::runtime_error(usage);
    }
}
} // namespace
} // namespace titan

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
    ::umask(0077);
#endif
    try {
        titan::run({argv + 1, argv + argc});
        return 0;
    } catch (const std::filesystem::filesystem_error&) {
        std::cerr << "Check the input paths, output permissions and free space\n";
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
    }
    return 1;
}
