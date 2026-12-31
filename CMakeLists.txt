cmake_minimum_required(VERSION 3.20)
project(TinyTitan LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(MSVC)
  add_compile_options("$<$<COMPILE_LANGUAGE:CXX>:/W4;/utf-8>")
else()
  add_compile_options("$<$<COMPILE_LANGUAGE:CXX>:-Wall;-Wextra;-Wpedantic>")
endif()

add_library(codec STATIC engine/codec.cpp)
target_include_directories(codec PUBLIC engine)

find_package(ICU REQUIRED COMPONENTS uc data)
add_executable(tinytitan native/main.cpp native/paths.cpp native/archive.cpp native/volumes.cpp)
target_compile_definitions(tinytitan PRIVATE _FILE_OFFSET_BITS=64)
target_link_libraries(tinytitan PRIVATE codec ICU::uc ICU::data)
if(MSVC)
  target_sources(tinytitan PRIVATE native/tinytitan.manifest)
elseif(MINGW)
  target_link_options(tinytitan PRIVATE -municode)
endif()

include(CTest)
if(BUILD_TESTING)
  find_package(Python3 3.9 REQUIRED COMPONENTS Interpreter)
  add_executable(codec_test engine/codec_test.cpp)
  target_link_libraries(codec_test PRIVATE codec)
  add_test(NAME codec COMMAND codec_test)
  add_test(NAME cli COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/native/test_cli.py
           $<TARGET_FILE:tinytitan>)
  add_test(NAME volumes COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/native/test_volumes.py
           $<TARGET_FILE:tinytitan>)
endif()

if(WIN32)
  add_subdirectory(native/windows)
endif()
