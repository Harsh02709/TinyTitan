// Made By Harsh Khatri (Harsh02709)
#include "explorer.hpp"
#include "resource.h"

#include <commctrl.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <algorithm>
#include <array>
#include <fstream>
#include <iterator>
#include <string_view>

namespace desktop {
namespace {
enum Action { compress, separate, extract, integrity };
constexpr std::array presets{L"fast", L"balanced", L"maximum", L"ultra", L"automatic"};
constexpr size_t max_inputs = 256;

// Validate the output leaf before joining it to the selected directory.
// Windows interprets device names even when followed by an extension.
bool output_name(const wstring& name) {
    if (name.empty() || name.size() > 255 || name.back() == L' ' || name.back() == L'.' ||
        name.find_first_of(L"\\/:*?\"<>|") != wstring::npos) return false;
    for (auto ch : name) {
        if (ch < 32 || (ch >= 127 && ch <= 159) || ch == 0x061c || ch == 0x200e ||
            ch == 0x200f || (ch >= 0x202a && ch <= 0x202e) ||
            (ch >= 0x2066 && ch <= 0x2069)) return false;
    }
    auto stem = name.substr(0, name.find(L'.'));
    while (!stem.empty() && stem.back() == L' ') stem.pop_back();
    for (auto& c : stem) if (c >= L'a' && c <= L'z') c -= L'a' - L'A';
    if (stem == L"CON" || stem == L"AUX" || stem == L"PRN" || stem == L"NUL" ||
        stem == L"CLOCK$" || stem == L"CONIN$" || stem == L"CONOUT$") return false;
    constexpr std::wstring_view digits = L"0123456789\u00b9\u00b2\u00b3";
    return stem.size() != 4 || (!stem.starts_with(L"COM") && !stem.starts_with(L"LPT")) ||
           digits.find(stem.back()) == digits.npos;
}

template<class T> struct Com {
    T* p = nullptr;
    ~Com() { if (p) p->Release(); }
};

Files choose(HWND owner, bool folders, bool many) {
    constexpr auto failed = L"Could not open the selection. Try a local file or folder.";
    Com<IFileOpenDialog> dialog;
    check(SUCCEEDED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER,
                                     IID_PPV_ARGS(&dialog.p))), failed);
    DWORD flags = FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR |
                  FOS_DONTADDTORECENT | FOS_NODEREFERENCELINKS;
    flags |= folders ? FOS_PICKFOLDERS : FOS_FILEMUSTEXIST;
    if (many) flags |= FOS_ALLOWMULTISELECT;
    check(SUCCEEDED(dialog.p->SetOptions(flags)), failed);
    auto hr = dialog.p->Show(owner);
    if (hr == HRESULT_FROM_WIN32(ERROR_CANCELLED)) return {};
    Com<IShellItemArray> items;
    check(SUCCEEDED(hr) && SUCCEEDED(dialog.p->GetResults(&items.p)), failed);
    DWORD count;
    check(SUCCEEDED(items.p->GetCount(&count)), failed);
    check(count <= max_inputs, L"Choose up to 256 inputs.");
    Files paths;
    for (DWORD i = 0; i < count; ++i) {
        Com<IShellItem> item;
        PWSTR path = nullptr;
        check(SUCCEEDED(items.p->GetItemAt(i, &item.p)) &&
              SUCCEEDED(item.p->GetDisplayName(SIGDN_FILESYSPATH, &path)) && path, failed);
        std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> name(path, CoTaskMemFree);
        paths.emplace_back(path);
    }
    return paths;
}

Files dropped(HDROP drop) {
    std::unique_ptr<std::remove_pointer_t<HDROP>, decltype(&DragFinish)> owner(drop, DragFinish);
    const UINT count = DragQueryFileW(drop, 0xffffffff, nullptr, 0);
    check(count <= max_inputs, L"Drop up to 256 inputs.");
    Files files;
    for (UINT i = 0; i < count; ++i) {
        const UINT len = DragQueryFileW(drop, i, nullptr, 0);
        wstring path(len + 1, L'\0');
        check(len && DragQueryFileW(drop, i, path.data(), len + 1) == len, L"Cannot read dropped path.");
        path.resize(len);
        files.emplace_back(path);
    }
    return files;
}

INT_PTR CALLBACK about(HWND window, UINT message, WPARAM w, LPARAM l) {
    if (message == WM_NOTIFY) {
        const auto* event = reinterpret_cast<NMHDR*>(l);
        if (event->idFrom == PROFILE_LINK && (event->code == NM_CLICK || event->code == NM_RETURN)) {
            ShellExecuteW(window, L"open", L"https://github.com/Harsh02709", nullptr, nullptr, SW_SHOW);
            return TRUE;
        }
    }
    if (message == WM_CLOSE || (message == WM_COMMAND && (LOWORD(w) == IDOK || LOWORD(w) == IDCANCEL))) {
        EndDialog(window, 0);
        return TRUE;
    }
    return FALSE;
}

INT_PTR CALLBACK explorer_dialog(HWND window, UINT message, WPARAM w, LPARAM) {
    if (message == WM_CLOSE) {
        EndDialog(window, IDCANCEL);
        return TRUE;
    }
    if (message != WM_COMMAND) return FALSE;
    const int action = LOWORD(w);
    if (action != ENABLE_ACTIONS && action != REMOVE_ACTIONS && action != IDCANCEL) return FALSE;
    EndDialog(window, action);
    return TRUE;
}

struct App {
    HWND window{};
    HFONT title{};
    Files files;
    fs::path folder, scratch;
    Job job;
    int initial = compress;
    bool smoke = false;

    ~App() {
        if (title) DeleteObject(title);
        if (!scratch.empty()) {
            std::error_code error;
            fs::remove_all(scratch, error);
        }
    }

    void text(int id, const wstring& value) { SetDlgItemTextW(window, id, value.c_str()); }
    void enable(int id, bool on) { EnableWindow(GetDlgItem(window, id), on); }
    void select(int id, int index) { SendDlgItemMessageW(window, id, CB_SETCURSEL, index, 0); }
    int selected(int id) const {
        return static_cast<int>(SendDlgItemMessageW(window, id, CB_GETCURSEL, 0, 0));
    }

    void ready() {
        const auto action = selected(MODE);
        const bool checking = action == integrity;
        const bool idle = !job.process;
        for (int id : {MODE, ADD_FILES, ABOUT_BUTTON, EXPLORER_BUTTON}) enable(id, idle);
        for (int id : {DESTINATION_LABEL, DESTINATION, BROWSE, OUTPUT_LABEL, OUTPUT_NAME})
            enable(id, idle && !checking);
        for (int id : {PRESET_LABEL, PRESET, ADD_FOLDER})
            enable(id, idle && (action == compress || action == separate));
        for (int id : {REMOVE_ITEM, CLEAR_ITEMS}) enable(id, idle && !files.empty());
        enable(IDOK, idle && !files.empty() && (checking || !folder.empty()));
        DragAcceptFiles(window, idle);
    }

    void refresh() {
        SendDlgItemMessageW(window, FILES, LB_RESETCONTENT, 0, 0);
        int width = 0;
        for (const auto& file : files) {
            SendDlgItemMessageW(window, FILES, LB_ADDSTRING, 0, reinterpret_cast<LPARAM>(file.c_str()));
            width = std::max(width, static_cast<int>(file.native().size()) * 24);
        }
        SendDlgItemMessageW(window, FILES, LB_SETHORIZONTALEXTENT, width, 0);
        if (!files.empty()) SendDlgItemMessageW(window, FILES, LB_SETCURSEL, files.size() - 1, 0);
        text(COUNT_TEXT, std::to_wstring(files.size()) + (files.size() == 1 ? L" item" : L" items"));
        const auto action = selected(MODE);
        const bool archives = action == extract || action == integrity;
        text(INPUT_LABEL, archives ? L"Drop .harsh archives here" : L"Drop files or folders here");
        text(DESTINATION, action == integrity ? L"No output files" : folder.native());
        ready();
        text(STATUS_TEXT, files.empty() ? (archives ? L"Add one or more .harsh archives." :
             L"Add files or drop them into this window.") :
             action == integrity ? L"Read all selected archives and check their checksums without extracting." :
             folder.empty() ? L"Browse for a destination folder." :
             L"Choose a new name. Existing files and folders are kept intact.");
    }

    void mode(int action) {
        select(MODE, action);
        text(OUTPUT_LABEL, action == compress ? L"New archive &name" : L"New folder &name");
        text(OUTPUT_NAME, action == integrity ? L"" : action == compress ? L"archive.harsh" :
             action == separate ? L"archives" : L"restored");
        text(IDOK, action == integrity ? L"Check integrity" : action == extract ? L"Extract" : L"Compress");
        refresh();
    }

    void add(const Files& more) {
        if (more.empty()) return;
        check(files.size() + more.size() <= max_inputs, L"Choose up to 256 inputs.");
        files.insert(files.end(), more.begin(), more.end());
        refresh();
    }

    fs::path destination(int action) {
        check(!folder.empty(), L"Choose a destination first.");
        wchar_t name[257]{};
        GetDlgItemTextW(window, OUTPUT_NAME, name, 257);
        wstring leaf(name);
        check(output_name(leaf), L"Enter a single portable name without reserved devices or trailing dots and spaces.");
        if (action == compress && _wcsicmp(fs::path(leaf).extension().c_str(), L".harsh")) {
            leaf += L".harsh";
            check(leaf.size() <= 255, L"Choose a shorter archive name.");
            text(OUTPUT_NAME, leaf);
        }
        const auto out = folder / leaf;
        check(GetFileAttributesW(out.c_str()) == INVALID_FILE_ATTRIBUTES &&
              GetLastError() == ERROR_FILE_NOT_FOUND, L"Choose a new, unused name in a writable folder.");
        return out;
    }

    void start() {
        check(!files.empty(), L"Choose one or more inputs first.");
        const auto action = selected(MODE);
        Files args;
        if (action == integrity) {
            args = {L"test"};
        } else if (action == extract) {
            const auto out = destination(action);
            if (files.size() == 1) args = {L"extract", files.front(), out};
            else args = {L"batch-extract", out};
        } else {
            const auto out = destination(action);
            auto effort = selected(PRESET);
            if (effort == 3 && MessageBoxW(window, L"Ultra uses more time and memory. Continue?",
                                           L"TinyTitan", MB_YESNO | MB_DEFBUTTON2) != IDYES) return;
            args = {action == separate ? L"batch-compress" : L"compress", L"--preset",
                    presets.at(effort), out};
        }
        if (action != extract || files.size() > 1) args.insert(args.end(), files.begin(), files.end());
        check(SetTimer(window, 1, 100, nullptr) != 0, L"Cannot monitor the operation.");
        try { job.start(args); }
        catch (...) { KillTimer(window, 1); throw; }
        ready();
        text(STATUS_TEXT, action == integrity ? L"Checking archive integrity..." :
             action == extract ? L"Extracting and checking integrity..." :
             L"Compressing and verifying against the originals...");
    }

    // Provide the same double-NUL terminated Unicode list that Explorer sends.
    void smoke_drop(const fs::path& path) {
        const auto& name = path.native();
        HGLOBAL memory = GlobalAlloc(GHND, sizeof(DROPFILES) + (name.size() + 2) * sizeof(wchar_t));
        check(memory != nullptr, L"Drop allocation failed");
        auto* drop = static_cast<DROPFILES*>(GlobalLock(memory));
        if (!drop) {
            GlobalFree(memory);
            throw L"Drop lock failed";
        }
        drop->pFiles = sizeof(DROPFILES);
        drop->fWide = TRUE;
        std::copy(name.begin(), name.end(), reinterpret_cast<wchar_t*>(drop + 1));
        GlobalUnlock(memory);
        // WM_DROPFILES takes ownership and calls DragFinish even when busy.
        SendMessageW(window, WM_DROPFILES, reinterpret_cast<WPARAM>(memory), 0);
    }

    void check_occupied(int action) {
        try { destination(action); }
        catch (const wchar_t*) { return; }
        throw L"Accepted an existing destination";
    }

    // Exercise the same dialog, child process and timer as an interactive run.
    void begin_smoke() {
        for (auto name : {L"..", L"dir/file", L"com\u00b9.harsh", L"aUx .txt", L"x:y",
                          L"nul", L"folder.", L"file\u202ex"}) {
            check(!output_name(name), L"Unsafe output name");
        }
        check(output_name(L"report & \u03a9.harsh"), L"Valid output name");
        GUID id{};
        wchar_t unique[40]{};
        check(SUCCEEDED(CoCreateGuid(&id)) && StringFromGUID2(id, unique, 40), L"GUID");
        auto dir = fs::temp_directory_path() / (wstring(L"TinyTitan check ") + unique);
        check(fs::create_directory(dir), L"Temporary directory");
        scratch = dir;
        folder = scratch;
        const auto project = scratch / L"project & \u03a9";
        check(fs::create_directories(project / L"empty"), L"Sample directory");
        const auto sample = project / L"test & \u03a9.bin";
        std::ofstream(sample, std::ios::binary) << "abc";
        smoke_drop(project);
        check(files == Files{project} && SendDlgItemMessageW(window, FILES, LB_GETCOUNT, 0, 0) == 1 &&
              IsWindowEnabled(GetDlgItem(window, IDOK)), L"Dropped folder missing");
        start();
        smoke_drop(sample);
        check(files == Files{project} && !IsWindowEnabled(GetDlgItem(window, IDOK)), L"Busy drop");
    }

    void next_smoke_step(bool ok) {
        const auto action = selected(MODE);
        if (action == compress) {
            check(ok, L"Compression failed");
            check_occupied(compress);
            files = {scratch / L"archive.harsh"};
            folder.clear();
            mode(integrity);
            check(IsWindowEnabled(GetDlgItem(window, IDOK)) && !IsWindowEnabled(GetDlgItem(window, BROWSE)) &&
                  !IsWindowEnabled(GetDlgItem(window, OUTPUT_NAME)) && !IsWindowEnabled(GetDlgItem(window, PRESET)),
                  L"Read-only controls");
        } else if (action == integrity && files.size() == 1) {
            check(ok && job.report.find(L"Archive checksums passed") != wstring::npos, L"Integrity check failed");
            const auto damaged = scratch / L"damaged.harsh";
            fs::copy_file(files.front(), damaged);
            // The last byte of "abc" precedes the 4-byte file CRC and 17-byte footer.
            std::fstream copy(damaged, std::ios::in | std::ios::out | std::ios::binary);
            copy.seekp(-22, std::ios::end);
            copy.put('X');
            copy.close();
            check(bool(copy), L"Cannot prepare damaged archive");
            add({damaged});
        } else if (action == integrity) {
            check(!ok && job.report.find(L"Block checksum mismatch") != wstring::npos, L"Missed damaged input");
            check(std::distance(fs::directory_iterator(scratch), fs::directory_iterator{}) == 3,
                  L"Unexpected output from read-only check");
            files.resize(1);
            folder = scratch;
            mode(extract);
            text(OUTPUT_NAME, L"project & \u03a9");
            check_occupied(extract);
            text(OUTPUT_NAME, L"restored");
        } else {
            check(ok && action == extract, L"Extraction failed");
            const auto project = scratch / L"restored" / L"project & \u03a9";
            check(fs::is_directory(project / L"empty") && fs::is_empty(project / L"empty"),
                  L"Missing empty folder");
            std::ifstream stream(project / L"test & \u03a9.bin", std::ios::binary);
            char data[4]{};
            stream.read(data, 4);
            check(stream.eof() && stream.gcount() == 3 && std::string(data, 3) == "abc", L"Mismatch");
            smoke = false;
            DestroyWindow(window);
            return;
        }
        start();
    }

    void poll() {
        if (!job.process || !job.finished()) return;
        KillTimer(window, 1);
        const bool ok = job.success();
        ready();
        if (smoke) next_smoke_step(ok);
        else text(STATUS_TEXT, !job.report.empty() ? job.report : ok ? L"Complete." :
                  L"Job failed. Check your installation, inputs and available space.");
    }

    void init(HWND dialog) {
        window = dialog;
        LOGFONTW font{};
        GetObjectW(reinterpret_cast<HFONT>(SendMessageW(window, WM_GETFONT, 0, 0)), sizeof(font), &font);
        font.lfHeight = font.lfHeight * 3 / 2;
        font.lfWeight = FW_BOLD;
        title = CreateFontIndirectW(&font);
        SendDlgItemMessageW(window, TITLE, WM_SETFONT, reinterpret_cast<WPARAM>(title), TRUE);
        for (auto value : {L"Compress together", L"One archive per item", L"Extract archives", L"Check integrity"})
            SendDlgItemMessageW(window, MODE, CB_ADDSTRING, 0, reinterpret_cast<LPARAM>(value));
        for (auto value : {L"Fast", L"Balanced", L"Maximum", L"Ultra", L"Automatic"})
            SendDlgItemMessageW(window, PRESET, CB_ADDSTRING, 0, reinterpret_cast<LPARAM>(value));
        // Keep one excess character so oversized pastes fail validation.
        SendDlgItemMessageW(window, OUTPUT_NAME, EM_SETLIMITTEXT, 256, 0);
        select(PRESET, 1);
        mode(initial);
        if (smoke) begin_smoke();
    }

    void command(int id, int event) {
        if (id == IDCANCEL) {
            if (job.process) text(STATUS_TEXT, L"Please wait for the operation to finish before closing.");
            else DestroyWindow(window);
            return;
        }
        if (job.process) return;
        switch (id) {
            case MODE: if (event == CBN_SELCHANGE) mode(selected(MODE)); break;
            case ADD_FILES: case ADD_FOLDER: add(choose(window, id == ADD_FOLDER, true)); break;
            case BROWSE:
                if (auto dest = choose(window, true, false); !dest.empty()) {
                    folder = dest.front();
                    refresh();
                }
                break;
            case REMOVE_ITEM: {
                auto i = SendDlgItemMessageW(window, FILES, LB_GETCURSEL, 0, 0);
                if (i >= 0) files.erase(files.begin() + i);
                refresh();
                break;
            }
            case CLEAR_ITEMS: files.clear(); refresh(); break;
            case EXPLORER_BUTTON: {
                auto action = DialogBoxW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(EXPLORER_DIALOG),
                                         window, explorer_dialog);
                check(action != -1, L"Could not open the Explorer settings.");
                if (action != ENABLE_ACTIONS && action != REMOVE_ACTIONS) break;
                HKEY classes;
                check(RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\Classes", 0, KEY_READ | KEY_WRITE,
                                    &classes) == ERROR_SUCCESS, explorer::failure);
                std::unique_ptr<std::remove_pointer_t<HKEY>, decltype(&RegCloseKey)> key(classes, RegCloseKey);
                explorer::configure(key.get(), application_path(), action == ENABLE_ACTIONS);
                SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
                text(STATUS_TEXT, action == ENABLE_ACTIONS ? L"Explorer actions enabled for this account."
                                                          : L"Explorer actions removed.");
                break;
            }
            case ABOUT_BUTTON:
                DialogBoxW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(ABOUT_DIALOG), window, about);
                break;
            case IDOK: start(); break;
        }
    }
};

INT_PTR CALLBACK dialog_proc(HWND dialog, UINT message, WPARAM w, LPARAM l) {
    auto* app = reinterpret_cast<App*>(GetWindowLongPtrW(dialog, DWLP_USER));
    if (message == WM_INITDIALOG) {
        app = reinterpret_cast<App*>(l);
        SetWindowLongPtrW(dialog, DWLP_USER, l);
    }
    if (!app) return FALSE;
    try {
        switch (message) {
            case WM_INITDIALOG: app->init(dialog); break;
            case WM_CLOSE: app->command(IDCANCEL, 0); break;
            case WM_COMMAND: app->command(LOWORD(w), HIWORD(w)); break;
            case WM_TIMER: app->poll(); break;
            case WM_DROPFILES:
                if (app->job.process) DragFinish(reinterpret_cast<HDROP>(w));
                else app->add(dropped(reinterpret_cast<HDROP>(w)));
                break;
            case WM_DESTROY: PostQuitMessage(app->smoke ? 1 : 0); break;
            default: return FALSE;
        }
    } catch (const wchar_t* reason) {
        if (app->smoke) DestroyWindow(dialog);
        else app->text(STATUS_TEXT, reason);
    } catch (...) {
        if (app->smoke) DestroyWindow(dialog);
        else app->text(STATUS_TEXT, L"Cannot process this selection. Check the paths and try again.");
    }
    return TRUE;
}

int run(HINSTANCE instance, int show) {
    int argc = 0;
    auto** argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv) return 1;
    std::unique_ptr<void, decltype(&LocalFree)> memory(argv, LocalFree);
    App app;
    app.smoke = argc == 2 && wstring(argv[1]) == L"--smoke-test";
    if (!app.smoke) {
        int first = 1;
        if (argc > 1 && wstring(argv[1]) == L"--extract") {
            app.initial = extract;
            ++first;
        } else if (argc > 1 && wstring(argv[1]) == L"--check") {
            app.initial = integrity;
            ++first;
        } else if (argc > 1 && wstring(argv[1]) == L"--compress") ++first;
        for (int i = first; i < argc; ++i) app.files.push_back(fs::absolute(argv[i]));
        if (app.files.size() > max_inputs) {
            MessageBoxW(nullptr, L"Choose up to 256 inputs.", L"TinyTitan", MB_OK);
            return 1;
        }
        if (first == 1 && !app.files.empty() &&
            std::all_of(app.files.begin(), app.files.end(), [](const auto& path) {
                return _wcsicmp(path.extension().c_str(), L".harsh") == 0;
            })) app.initial = extract;
    }
    HWND dialog = CreateDialogParamW(instance, MAKEINTRESOURCEW(MAIN_DIALOG), nullptr,
                                     dialog_proc, reinterpret_cast<LPARAM>(&app));
    if (!dialog) return 1;
    if (!app.smoke) ShowWindow(dialog, show);
    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        if (!IsDialogMessageW(dialog, &msg)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    return static_cast<int>(msg.wParam);
}
} // namespace
} // namespace desktop

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int show) {
    INITCOMMONCONTROLSEX controls{sizeof(controls), ICC_STANDARD_CLASSES | ICC_LINK_CLASS};
    if (!InitCommonControlsEx(&controls) ||
        FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE))) return 1;
    int result = 1;
    try { result = desktop::run(instance, show); }
    catch (...) { result = 1; }
    CoUninitialize();
    return result;
}
