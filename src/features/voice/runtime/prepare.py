"""Prepare browser speech assets from checksummed upstream artifacts."""
import concurrent.futures
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
import zipfile

RUNTIME = Path(__file__).resolve().parent
PROJECT = RUNTIME.parents[3]
OUTPUT = PROJECT / "public" / "voice" / "v1"
PIPER_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/ru/ru_RU/"
VOSK_BASE = "https://alphacephei.com/vosk/models/"
WHISPER_BASE = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/"

# Model ids match the ids in src/features/voice/models.ts.
VOSK = {
    "vosk-model-small-ru-0.22": "961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4",
    "vosk-model-small-ru-0.4": "7a12c021d04a359ec07dc582bb3203dd3c225ade3c5598958458c5f973b44811",
    "vosk-model-small-ru-0.15": "09157fb0d7e63fcf387bf35480248eafea40d4f516c4cbf8bb001da82fce7303",
    "vosk-model-small-ru-0.3": "6ac5e422fe49c92eeefb0409fffd1c152b8b7c2fc6b3eb383ce5ba0cb3719a69",
}
WHISPER = {
    "ggml-tiny-q5_1": "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7",
    "ggml-base-q5_1": "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
    "ggml-small-q5_1": "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
}
# voice: (model checksum, configuration checksum)
PIPER = {
    "ru_RU-denis-medium": (
        "15fab56e11a097858ee115545d0f697fc2a316c41a291a5362349fb870411b0a",
        "831c860dac0b5073eaa81610a0a638ec23d90a6cf8e5f871b4485c2cec3767c8",
    ),
    "ru_RU-dmitri-medium": (
        "f073356ebc4bd0f80c5af58df2953a5988bd5bdab1eb38635ce960b071fbefcb",
        "667ef3117bc642c2892dff7690d8bdc8ca4228aeaa783b2dc1416df632855e0d",
    ),
    "ru_RU-ruslan-medium": (
        "72a5f88e0b20928064eb45d88e1daa21f8af62d18613580d32cbb4aed48dcf7f",
        "706a4fb17bc304abd07809b552deae615e64dcbffbfbd09854ba37ca59e88117",
    ),
    "ru_RU-irina-medium": (
        "8ff38212d23da300bbe3705c645e6e5b9475f0bfde01558eb17813e22acaaaaa",
        "c2ec28bb38e2b59e93b959b3e40348c1afebbd272f30fed5d41205d08e98a9d7",
    ),
}
DEFAULTS = {
    "vosk": ["vosk-model-small-ru-0.22"],
    "whisper": ["ggml-tiny-q5_1"],
    "piper": ["ru_RU-denis-medium"],
}

ARTIFACTS = {
    "whisper-source.tar.gz": (
        "https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v1.8.2",
        "bcee25589bb8052d9e155369f6759a05729a2022d2a8085c1aa4345108523077",
    ),
}
for _name, _digest in VOSK.items():
    ARTIFACTS[_name + ".zip"] = (VOSK_BASE + _name + ".zip", _digest)
for _name, _digest in WHISPER.items():
    ARTIFACTS[_name + ".bin"] = (WHISPER_BASE + _name + ".bin", _digest)
for _name, (_model, _config) in PIPER.items():
    _voice = _name.split("-")[1]
    ARTIFACTS[_name + ".onnx"] = (f"{PIPER_BASE}{_voice}/medium/{_name}.onnx", _model)
    ARTIFACTS[_name + ".onnx.json"] = (f"{PIPER_BASE}{_voice}/medium/{_name}.onnx.json", _config)


def selected_models():
    """BUDDEE_VOICE_PROFILE=light prepares only the default models, full prepares all."""
    profile = os.environ.get("BUDDEE_VOICE_PROFILE", "full")
    if profile == "light":
        return DEFAULTS
    if profile != "full":
        raise ValueError("BUDDEE_VOICE_PROFILE must be full or light")
    return {"vosk": list(VOSK), "whisper": list(WHISPER), "piper": list(PIPER)}


def sha256(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def download(cache, name):
    url, digest = ARTIFACTS[name]
    path = cache / name
    if path.exists() and sha256(path) == digest:
        return path
    print(f"Downloading {name}", flush=True)
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as output:
        temp = Path(output.name)
        try:
            with urllib.request.urlopen(url, timeout=90) as response:
                shutil.copyfileobj(response, output)
            output.flush()
            if sha256(temp) != digest:
                raise ValueError(f"Unexpected SHA-256 for {name}")
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    return path


def copy_runtime(output):
    subprocess.run([
        "corepack", "pnpm", "exec", "tsc", "--target", "es2022",
        "--module", "esnext", "--moduleResolution", "bundler", "--strict",
        "--skipLibCheck", "--outDir", str(output),
        str(RUNTIME / "capture.worklet.ts"), str(RUNTIME / "inference.worker.ts"),
    ], cwd=PROJECT, check=True)
    # The inference worker loads classic Emscripten scripts via importScripts.
    worker = output / "inference.worker.js"
    worker.write_text(worker.read_text().removesuffix("export {};\n"))
    node_modules = PROJECT / "node_modules"
    for name in ("ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"):
        shutil.copyfile(node_modules / "onnxruntime-web" / "dist" / name, output / name)
    for name in ("piper_phonemize.js", "piper_phonemize.data", "piper_phonemize.wasm"):
        shutil.copyfile(node_modules / "@diffusionstudio" / "piper-wasm" / "build" / name, output / name)


def pack_vosk(archive, work, output, name):
    model = work / name
    with zipfile.ZipFile(archive) as source:
        source.extractall(work)
    with (output / f"{model.name}.tar.gz").open("wb") as file:
        with gzip.GzipFile(filename="", mode="wb", fileobj=file, mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w") as tar:
                for path in sorted(model.rglob("*")):
                    info = tar.gettarinfo(path, path.relative_to(work).as_posix())
                    info.uid = info.gid = info.mtime = 0
                    info.uname = info.gname = ""
                    if path.is_file():
                        with path.open("rb") as data:
                            tar.addfile(info, data)
                    else:
                        tar.addfile(info)


def build_whisper(archive, work):
    with tarfile.open(archive) as source:
        source.extractall(work, filter="data")
    for name in ("whisper-binding.cpp", "build-whisper.sh"):
        shutil.copyfile(RUNTIME / name, work / name)
    subprocess.run([
        "docker", "run", "--rm", "--user", f"{os.getuid()}:{os.getgid()}",
        "-v", f"{work}:/work", "emscripten/emsdk:4.0.12",
        "sh", "/work/build-whisper.sh", "/work/whisper.cpp-1.8.2",
        "/work/assets", "/work/whisper-binding.cpp",
    ], check=True)


def main():
    cache = Path(os.environ.get("BUDDEE_VOICE_DOWNLOAD_CACHE",
                                Path.home() / ".cache" / "buddee-voice"))
    cache.mkdir(parents=True, exist_ok=True)
    models = selected_models()
    names = ["whisper-source.tar.gz"]
    names += [name + ".zip" for name in models["vosk"]]
    names += [name + ".bin" for name in models["whisper"]]
    for name in models["piper"]:
        names += [name + ".onnx", name + ".onnx.json"]
    with tempfile.TemporaryDirectory(prefix="buddee-voice-") as directory:
        work = Path(directory)
        assets = work / "assets"
        assets.mkdir()
        with concurrent.futures.ThreadPoolExecutor() as pool:
            downloads = {name: pool.submit(download, cache, name) for name in names}
            whisper = pool.submit(lambda: build_whisper(downloads["whisper-source.tar.gz"].result(), work))
            copy_runtime(assets)
            for name in models["vosk"]:
                pack_vosk(downloads[name + ".zip"].result(), work, assets, name)
            for name in names:
                if name.endswith((".bin", ".onnx", ".onnx.json")):
                    shutil.copyfile(downloads[name].result(), assets / name)
            whisper.result()
        (assets / "models.json").write_text(json.dumps(models, indent=2) + "\n")
        OUTPUT.mkdir(parents=True, exist_ok=True)
        for asset in assets.iterdir():
            temp = OUTPUT / (asset.name + ".tmp")
            shutil.copyfile(asset, temp)
            temp.replace(OUTPUT / asset.name)
    print(f"Speech assets prepared in {OUTPUT.relative_to(PROJECT)}")


if __name__ == "__main__":
    main()
