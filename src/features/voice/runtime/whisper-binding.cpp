#include "whisper.h"

#include <emscripten/bind.h>
#include <algorithm>
#include <cstdint>
#include <stdexcept>
#include <string>

namespace {
whisper_context * context = nullptr;

void load_model(uintptr_t address, size_t size) {
    auto params = whisper_context_default_params();
    params.use_gpu = false;
    context = whisper_init_from_buffer_with_params(reinterpret_cast<void *>(address), size, params);
    if (!context) {
        throw std::runtime_error("Cannot load Whisper model");
    }
}

std::string transcribe(uintptr_t address, int count) {
    auto params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = 1;
    // Each encoder position spans 20 ms. Include padding for short requests.
    params.audio_ctx = std::clamp(((count / 320 + 127) / 128 + 1) * 128, 512, 1500);
    params.language = "ru";
    params.translate = false;
    params.no_context = true;
    params.no_timestamps = true;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.suppress_blank = true;
    params.suppress_nst = true;
    if (!context || whisper_full(context, params, reinterpret_cast<const float *>(address), count)) {
        throw std::runtime_error("Whisper transcription failed");
    }
    std::string text;
    for (int i = 0; i < whisper_full_n_segments(context); ++i) {
        text += whisper_full_get_segment_text(context, i);
    }
    return text;
}
}

EMSCRIPTEN_BINDINGS(buddee_whisper) {
    emscripten::function("loadModel", &load_model);
    emscripten::function("transcribe", &transcribe);
}
