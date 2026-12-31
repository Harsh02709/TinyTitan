#pragma once
#include <windows.h>

#include <filesystem>
#include <memory>
#include <string>
#include <vector>

namespace desktop {
namespace fs = std::filesystem;
using std::wstring;
using Files = std::vector<fs::path>;

inline void check(bool ok, const wchar_t* reason) {
    if (!ok) throw reason;
}

struct Close {
    void operator()(HANDLE h) const { if (h != INVALID_HANDLE_VALUE) CloseHandle(h); }
};
using Handle = std::unique_ptr<void, Close>;

// The sibling CLI uses the Microsoft C runtime argument parser. Quotes are
// invalid in file names. Double trailing backslashes before the closing quote.
inline wstring quote(const fs::path& path) {
    const auto& text = path.native();
    check(text.find(L'"') == wstring::npos, L"A path contains a quotation mark.");
    size_t trailing = 0;
    for (auto i = text.rbegin(); i != text.rend() && *i == L'\\'; ++i) ++trailing;
    return L"\"" + text + wstring(trailing, L'\\') + L"\"";
}

inline fs::path application_path() {
    wstring module(32768, L'\0');
    auto n = GetModuleFileNameW(nullptr, module.data(), static_cast<DWORD>(module.size()));
    check(n && n < module.size(), L"Cannot locate the application.");
    module.resize(n);
    return fs::path(module);
}

struct Job {
    Handle process, pipe;
    wstring report;

    void start(const Files& args) {
        constexpr auto failed = L"Cannot start tinytitan.exe. Check the installation.";
        const auto folder = application_path().parent_path();
        const fs::path cli = folder / L"tinytitan.exe";
        wstring command = quote(cli);
        for (const auto& arg : args) {
            command += L" " + quote(arg);
            check(command.size() < 32767, L"Too many long paths. Try a smaller batch.");
        }

        // Inherit only a null input and this job's private report pipe.
        SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
        HANDLE read, write;
        check(CreatePipe(&read, &write, &security, 0) != FALSE, failed);
        Handle receiver(read), sender(write);
        Handle input(CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                 &security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
        check(input.get() != INVALID_HANDLE_VALUE, failed);
        SIZE_T bytes = 0;
        InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes);
        std::vector<unsigned char> buffer(bytes);
        auto list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(buffer.data());
        check(InitializeProcThreadAttributeList(list, 1, 0, &bytes) != FALSE, failed);
        using List = std::remove_pointer_t<LPPROC_THREAD_ATTRIBUTE_LIST>;
        std::unique_ptr<List, decltype(&DeleteProcThreadAttributeList)>
            attributes(list, DeleteProcThreadAttributeList);
        HANDLE handles[]{input.get(), write};
        check(UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                        handles, sizeof(handles), nullptr, nullptr) != FALSE, failed);
        STARTUPINFOEXW info{};
        info.lpAttributeList = list;
        info.StartupInfo.cb = sizeof(info);
        info.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        info.StartupInfo.hStdInput = input.get();
        info.StartupInfo.hStdOutput = info.StartupInfo.hStdError = write;
        PROCESS_INFORMATION child{};
        check(CreateProcessW(cli.c_str(), command.data(), nullptr, nullptr, TRUE,
                             CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, nullptr,
                             folder.c_str(), &info.StartupInfo, &child) != FALSE, failed);
        CloseHandle(child.hThread);
        process.reset(child.hProcess);
        pipe = std::move(receiver);
        report.clear();
    }

    // Called on a timer. These CLI commands emit short ASCII summaries.
    bool finished() {
        const bool done = WaitForSingleObject(process.get(), 0) == WAIT_OBJECT_0;
        char text[512];
        DWORD available = 0, count = 0;
        while (PeekNamedPipe(pipe.get(), nullptr, 0, nullptr, &available, nullptr) && available) {
            if (!ReadFile(pipe.get(), text, sizeof(text), &count, nullptr) || !count) break;
            if (report.size() < 1024) report.append(text, text + count);
        }
        if (done) pipe.reset();
        return done;
    }

    bool success() {
        DWORD code;
        const bool ok = GetExitCodeProcess(process.get(), &code) && code == 0;
        process.reset();
        return ok;
    }
};
} // namespace desktop
