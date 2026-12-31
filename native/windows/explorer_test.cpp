// Use a private, temporary subtree that Explorer never reads.
#include "explorer.hpp"
#include <objbase.h>
#include <iostream>
#include <string_view>

namespace {
using namespace desktop;
using namespace desktop::explorer;

void expect_conflict(HKEY root, const fs::path& app) {
    for (bool enable : {true, false}) {
        try { configure(root, app, enable); }
        catch (const wchar_t* reason) {
            if (std::wstring_view(reason) == conflict) continue;
            throw;
        }
        throw L"Accepted conflicting registration";
    }
}

// Supply raw values through Windows rather than sharing the production writer.
void malformed(HKEY root, const fs::path& app, const Value& value, DWORD type,
               const wchar_t* data, DWORD bytes) {
    HKEY raw = nullptr;
    check(RegOpenKeyExW(root, value.key.c_str(), 0, KEY_SET_VALUE, &raw) == ERROR_SUCCESS, L"Open key");
    std::unique_ptr<std::remove_pointer_t<HKEY>, decltype(&RegCloseKey)> opened(raw, RegCloseKey);
    check(RegSetValueExW(raw, value.name.c_str(), 0, type, reinterpret_cast<const BYTE*>(data), bytes)
          == ERROR_SUCCESS, L"Set test value");
    expect_conflict(root, app);
    value.add(root);
}
} // namespace

int main() {
    using namespace desktop;
    using namespace desktop::explorer;
    GUID id{};
    wchar_t guid[40]{};
    if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, guid, 40)) return 1;
    const wstring temp = wstring(L"Software\\TinyTitan-Check-") + guid;
    HKEY key = nullptr;
    DWORD created = 0;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, temp.c_str(), 0, nullptr, 0, KEY_ALL_ACCESS,
                        nullptr, &key, &created) != ERROR_SUCCESS) return 1;
    if (created != REG_CREATED_NEW_KEY) { RegCloseKey(key); return 1; }
    int result = 1;
    const wchar_t* stage = L"Setup";
    try {
        const fs::path app = L"C:\\Some folder & \u03a9\\TinyTitanDesktop.exe";
        const Value existing{L".harsh", L"", L"Other.Archive"};
        const Value other{L".harsh\\OpenWithProgids", L"Other.Archive", L""};
        const Value association{other.key, L"TinyTitan.Archive.1", L""};
        const Value action{L"*\\shell\\TinyTitan.Compress\\command", L"",
                           L"\"C:\\Some folder & \u03a9\\TinyTitanDesktop.exe\" --compress \"%1\""};
        const Value restore{L"TinyTitan.Archive.1\\shell\\open\\command", L"",
                            quote(app) + L" --extract \"%1\""};
        existing.add(key);
        other.add(key);
        stage = L"Enable";
        configure(key, app, true);
        stage = L"Re-enable";
        configure(key, app, true);
        stage = L"Check existing values";
        check(existing.exists(key) && other.exists(key) && association.exists(key), L"Association");
        stage = L"Check commands";
        check(action.exists(key) && restore.exists(key), L"Command line quoting");
        stage = L"Conflict";
        expect_conflict(key, L"C:\\Another copy\\TinyTitanDesktop.exe");
        check(action.exists(key) && restore.exists(key), L"Conflicting application");
        const auto length = static_cast<DWORD>(action.text.size() * sizeof(wchar_t));
        const wstring longer = action.text + L"!?";
        stage = L"Wrong command type";
        malformed(key, app, action, REG_BINARY, action.text.c_str(), length + sizeof(wchar_t));
        stage = L"Missing terminator";
        malformed(key, app, action, REG_SZ, longer.c_str(), length);
        stage = L"Oversized command";
        malformed(key, app, action, REG_SZ, longer.c_str(), length + 3 * sizeof(wchar_t));
        stage = L"Nonempty association marker";
        malformed(key, app, association, REG_NONE, L"X", sizeof(wchar_t));
        check(association.exists(key) && action.exists(key) && restore.exists(key), L"Preserve commands");
        stage = L"Remove";
        configure(key, app, false);
        configure(key, app, false);
        check(!association.exists(key) && !action.exists(key) && !restore.exists(key), L"Removal");
        check(existing.exists(key) && other.exists(key), L"Preserve existing associations");
        result = 0;
    } catch (const wchar_t* error) { std::wcerr << stage << L" - " << error << L'\n'; }
    catch (...) {}
    RegCloseKey(key);
    if (RegDeleteTreeW(HKEY_CURRENT_USER, temp.c_str()) != ERROR_SUCCESS) return 1;
    return result;
}
