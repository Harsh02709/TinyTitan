#!/bin/sh
set -eu
mkdir -p public
"${CXX_WASM:-clang++}" --target=wasm32 -fuse-ld="$(command -v wasm-ld)" -std=c++20 -O3 -Wall -Wextra -Wpedantic \
  -ffreestanding -fno-builtin -nostdlib -fno-exceptions -fno-rtti \
  -Wl,--no-entry,--strip-all,--export-memory,--initial-memory=8388608,--max-memory=8388608 \
  -Wl,--export=input_buffer,--export=output_buffer,--export=encode,--export=decode \
  engine/codec.cpp -o public/codec.wasm
