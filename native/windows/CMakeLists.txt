enable_language(RC)
add_executable(tinytitan_desktop WIN32 desktop.cpp desktop.rc)
set_target_properties(tinytitan_desktop PROPERTIES
  OUTPUT_NAME TinyTitanDesktop
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")
target_compile_definitions(tinytitan_desktop PRIVATE
  UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0601)
target_link_libraries(tinytitan_desktop PRIVATE comctl32 ole32 shell32 uuid advapi32)
add_dependencies(tinytitan_desktop tinytitan)
if(MSVC)
  target_sources(tinytitan_desktop PRIVATE desktop.manifest)
elseif(MINGW)
  target_link_options(tinytitan_desktop PRIVATE -municode)
endif()

if(BUILD_TESTING)
  add_executable(explorer_test explorer_test.cpp)
  target_compile_definitions(explorer_test PRIVATE UNICODE _UNICODE NOMINMAX _WIN32_WINNT=0x0601)
  target_link_libraries(explorer_test PRIVATE ole32 advapi32)
  add_test(NAME explorer_registration COMMAND explorer_test)
  add_test(NAME windows_desktop COMMAND tinytitan_desktop --smoke-test)
  set_tests_properties(windows_desktop PROPERTIES TIMEOUT 45)
endif()
