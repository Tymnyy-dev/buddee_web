#!/bin/sh
set -eu
source_dir=$1
target_dir=$2
binding=$3

# The upstream browser demo uses pthreads. This worker owns a single CPU context.
sed -i '/set(CMAKE_C_FLAGS .* -pthread")/d; /set(CMAKE_CXX_FLAGS .* -pthread")/d' "$source_dir/CMakeLists.txt"
emcmake cmake -S "$source_dir" -B "$source_dir/build" \
  -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
  -DCMAKE_HAVE_LIBC_PTHREAD=1 -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_BACKEND_DL=OFF
cmake --build "$source_dir/build" --parallel 2
em++ -O3 -msimd128 --bind -I"$source_dir/include" -I"$source_dir/ggml/include" \
  "$binding" "$source_dir/build/src/libwhisper.a" \
  "$source_dir/build/ggml/src/libggml.a" "$source_dir/build/ggml/src/libggml-cpu.a" \
  "$source_dir/build/ggml/src/libggml-base.a" \
  -sMODULARIZE=1 -sEXPORT_NAME=createBuddeeWhisper -sENVIRONMENT=worker \
  -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=5242880 \
  -sEXPORTED_FUNCTIONS='["_malloc","_free"]' -sEXPORTED_RUNTIME_METHODS='["HEAPU8"]' \
  -o "$target_dir/whisper.js"
