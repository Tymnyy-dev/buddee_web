"""Prepare browser speech assets from checksummed upstream artifacts."""
import concurrent.futures
import gzip
import hashlib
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
VOICE = "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/ru/ru_RU/denis/medium/"
ARTIFACTS = {
    "vosk.zip": (
        "https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip",
        "961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4",
    ),
    "ggml-tiny-q5_1.bin": (
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin",
        "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7",
    ),
    "ru_RU-denis-medium.onnx": (
        VOICE + "ru_RU-denis-medium.onnx",
        "15fab56e11a097858ee115545d0f697fc2a316c41a291a5362349fb870411b0a",
    ),
    "ru_RU-denis-medium.onnx.json": (
        VOICE + "ru_RU-denis-medium.onnx.json",
        "831c860dac0b5073eaa81610a0a638ec23d90a6cf8e5f871b4485c2cec3767c8",
    ),
    "whisper-source.tar.gz": (
        "https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v1.8.2",
        "bcee25589bb8052d9e155369f6759a05729a2022d2a8085c1aa4345108523077",
    ),
}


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


def pack_vosk(archive, work, output):
    model = work / "vosk-model-small-ru-0.22"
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
    with tempfile.TemporaryDirectory(prefix="buddee-voice-") as directory:
        work = Path(directory)
        assets = work / "assets"
        assets.mkdir()
        with concurrent.futures.ThreadPoolExecutor() as pool:
            downloads = {name: pool.submit(download, cache, name) for name in ARTIFACTS}
            whisper = pool.submit(lambda: build_whisper(downloads["whisper-source.tar.gz"].result(), work))
            copy_runtime(assets)
            pack_vosk(downloads["vosk.zip"].result(), work, assets)
            for name in ("ggml-tiny-q5_1.bin", "ru_RU-denis-medium.onnx", "ru_RU-denis-medium.onnx.json"):
                shutil.copyfile(downloads[name].result(), assets / name)
            whisper.result()
        OUTPUT.mkdir(parents=True, exist_ok=True)
        for asset in assets.iterdir():
            temp = OUTPUT / (asset.name + ".tmp")
            shutil.copyfile(asset, temp)
            temp.replace(OUTPUT / asset.name)
    print(f"Speech assets prepared in {OUTPUT.relative_to(PROJECT)}")


if __name__ == "__main__":
    main()
