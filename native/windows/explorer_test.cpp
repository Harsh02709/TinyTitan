// Use a private, temporary subtree that Explorer never reads.
#include "explorer.hpp"
#include <objbase.h>
#include <iostream>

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
        for (bool enable : {true, false}) {
            bool refused = false;
            try { configure(key, L"C:\\Another copy\\TinyTitanDesktop.exe", enable); }
            catch (const wchar_t*) { refused = true; }
            check(refused && action.exists(key) && restore.exists(key), L"Conflicting application");
        }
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
