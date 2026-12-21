"""Download the Kokoro voice model (about 120 MB) for local speech. Safe to re-run.

    python -m app.scripts.download_voice_model

Files come from the kokoro-onnx project's release and are checked against known SHA-256 sums.
Weights: Apache-2.0 (hexgrad/Kokoro-82M).
"""

import hashlib
import sys
import urllib.request

from app.domains.speech.providers import KOKORO_MODEL, KOKORO_VOICES, MODEL_DIR

BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
FILES = {
    KOKORO_MODEL: "6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb",
    KOKORO_VOICES: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}


def main() -> int:
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for name, expected in FILES.items():
        path = MODEL_DIR / name
        if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == expected:
            print(f"= {name} is already there")
            continue
        print(f"+ downloading {name} ...")
        part = path.with_suffix(".part")
        urllib.request.urlretrieve(BASE + name, part)
        actual = hashlib.sha256(part.read_bytes()).hexdigest()
        if actual != expected:
            part.unlink()
            print(f"! {name} has an unexpected checksum, not installed: {actual}")
            return 1
        part.replace(path)
    print(f"Done: {MODEL_DIR}. Set TTS_PROVIDER=kokoro in .env and restart the backend.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
