#!/bin/sh
# Rebuilds stretch.wasm from stretch.cpp and the vendored Signalsmith sources.
# Needs Zig 0.17.1 (`pip install ziglang==0.17.1`, or a zig binary on PATH).
# The generated stretch.wasm is committed, so building SandBox itself does not
# need Zig.
set -eu
cd "$(dirname "$0")"
if command -v zig >/dev/null 2>&1; then ZIG="zig"; else ZIG="python3 -m ziglang"; fi
$ZIG version | grep -qx '0.17.1' || { echo "expected Zig 0.17.1" >&2; exit 1; }
$ZIG c++ -target wasm32-wasi -mexec-model=reactor \
	-std=c++17 -O3 -ffast-math -fno-exceptions -fno-rtti -DNDEBUG \
	-I ../../../third_party \
	-Wl,--strip-all \
	-o stretch.wasm stretch.cpp
ls -l stretch.wasm
