#pragma once
#include "job.hpp"

// Register optional verbs for this user. Only Explorer launches the GUI, and
// only after the user chooses an action. Never change the default application.
namespace desktop::explorer {
constexpr auto failure = L"Could not update Explorer. Check your permissions and try again.";
constexpr auto conflict = L"Existing Explorer settings differ. Remove the actions from the original copy first.";

struct Value {
    wstring key, name, text;

    // Reject differences before making any changes, including different types
    // and longer strings. The OpenWithProgids entry is an empty REG_NONE.
    bool exists(HKEY root) const {
        // Read the raw stored bytes once. RegGetValue can reserve additional
        // room for a string terminator when asked for a size without a buffer.
        HKEY raw = nullptr;
        auto status = RegOpenKeyExW(root, key.c_str(), 0, KEY_QUERY_VALUE, &raw);
        if (status == ERROR_FILE_NOT_FOUND || status == ERROR_PATH_NOT_FOUND) return false;
        check(status == ERROR_SUCCESS, failure);
        std::unique_ptr<std::remove_pointer_t<HKEY>, decltype(&RegCloseKey)> opened(raw, RegCloseKey);
        wstring data(text.size() + 1, L'\0');
        DWORD type = 0, size = static_cast<DWORD>(data.size() * sizeof(wchar_t));
        status = RegQueryValueExW(raw, name.c_str(), nullptr, &type,
                                  reinterpret_cast<BYTE*>(data.data()), &size);
        if (status == ERROR_FILE_NOT_FOUND) return false;
        check(status != ERROR_MORE_DATA, conflict);
        check(status == ERROR_SUCCESS, failure);
        if (text.empty()) {
            check(type == REG_NONE && size == 0, conflict);
        } else {
            check(type == REG_SZ && size == data.size() * sizeof(wchar_t) &&
                  data.back() == 0 && data.compare(0, text.size(), text) == 0, conflict);
        }
        return true;
    }

    void add(HKEY root) const {
        HKEY raw = nullptr;
        check(RegCreateKeyExW(root, key.c_str(), 0, nullptr, 0, KEY_SET_VALUE,
                              nullptr, &raw, nullptr) == ERROR_SUCCESS, failure);
        std::unique_ptr<std::remove_pointer_t<HKEY>, decltype(&RegCloseKey)> opened(raw, RegCloseKey);
        auto bytes = static_cast<DWORD>((text.size() + 1) * sizeof(wchar_t));
        check(RegSetValueExW(raw, name.c_str(), 0, text.empty() ? REG_NONE : REG_SZ,
                             reinterpret_cast<const BYTE*>(text.c_str()), text.empty() ? 0 : bytes)
              == ERROR_SUCCESS, failure);
    }

    void remove(HKEY root) const {
        if (exists(root))
            check(RegDeleteKeyValueW(root, key.c_str(), name.c_str()) == ERROR_SUCCESS, failure);
    }
};

// Stop at the TinyTitan key. Never prune shared file type or shell keys.
inline void prune(HKEY root, const wstring& path) {
    HKEY key;
    if (RegOpenKeyExW(root, path.c_str(), 0, KEY_READ, &key) != ERROR_SUCCESS) return;
    DWORD children = 0, values = 0;
    auto status = RegQueryInfoKeyW(key, nullptr, nullptr, nullptr, &children, nullptr, nullptr,
                                   &values, nullptr, nullptr, nullptr, nullptr);
    RegCloseKey(key);
    if (status == ERROR_SUCCESS && !children && !values) RegDeleteKeyW(root, path.c_str());
}

inline void configure(HKEY root, const fs::path& exe, bool enable) {
    check(exe.native().find(L'%') == wstring::npos && !exe.native().starts_with(L"\\\\"),
          L"Keep the application in a local folder without percent signs.");
    const auto program = quote(exe);
    const auto pack = program + L" --compress \"%1\"";
    const auto extract = program + L" --extract \"%1\"";
    const wstring id = L"TinyTitan.Archive.1";
    std::vector<Value> values{
        {id, L"", L"TinyTitan Archive"},
        {id + L"\\shell\\open\\command", L"", extract},
        {L".harsh\\OpenWithProgids", id, L""}
    };
    std::vector<wstring> keys{id + L"\\shell\\open\\command", id + L"\\shell\\open", id + L"\\shell", id};
    auto verb = [&](const wstring& path, const wstring& label, const wstring& command) {
        values.push_back({path, L"", label});
        values.push_back({path, L"MultiSelectModel", L"Single"});
        values.push_back({path + L"\\command", L"", command});
        keys.push_back(path + L"\\command");
        keys.push_back(path);
    };
    verb(L"*\\shell\\TinyTitan.Compress", L"Compress with TinyTitan", pack);
    verb(L"Directory\\shell\\TinyTitan.Compress", L"Compress with TinyTitan", pack);
    verb(L"SystemFileAssociations\\.harsh\\shell\\TinyTitan.Extract", L"Extract with TinyTitan", extract);

    std::vector<const Value*> changes;
    for (const auto& value : values) if (value.exists(root) != enable) changes.push_back(&value);
    size_t done = 0;
    try {
        for (const auto* value : changes) {
            if (enable) value->add(root);
            else value->remove(root);
            ++done;
        }
    } catch (...) {
        // Roll back just this operation. Leave unrelated settings untouched.
        while (done) {
            const auto& value = *changes[--done];
            try {
                if (enable) value.remove(root);
                else if (!value.exists(root)) value.add(root);
            } catch (...) { /* A later retry can complete a partial operation. */ }
        }
        throw;
    }
    if (!enable) for (const auto& key : keys) prune(root, key);
}
} // namespace desktop::explorer
