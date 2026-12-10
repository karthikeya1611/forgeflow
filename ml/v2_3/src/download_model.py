"""Download a HuggingFace encoder model cleanly to a local directory with progress & resume."""
from __future__ import annotations

import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
CACHE_ROOT = REPO_ROOT / "ml" / "v2_3" / "cache" / "local_models"

FILES = [
    "config.json",
    "tokenizer_config.json",
    "vocab.json",
    "merges.txt",
    "sentencepiece.bpe.model",
    "tokenizer.json",
    "special_tokens_map.json",
    "added_tokens.json",
    "pytorch_model.bin",
]


def download_file(url: str, dest: Path, required: bool = False) -> bool:
    if dest.exists() and dest.stat().st_size > 0:
        print(f"  [skip] {dest.name} ({dest.stat().st_size / 1048576:.2f} MB cached)", flush=True)
        return True
    tmp = dest.with_suffix(dest.suffix + ".part")
    existing = tmp.stat().st_size if tmp.exists() else 0
    headers = {"User-Agent": "forgeflow-downloader/1.0"}
    if existing > 0:
        headers["Range"] = f"bytes={existing}-"
    req = urllib.request.Request(url, headers=headers)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            resumed = (resp.status == 206 and existing > 0)
            content_len = int(resp.headers.get("Content-Length", 0))
            total = (existing + content_len) if resumed else content_len
            got = existing if resumed else 0
            if resumed:
                print(f"  [resume] {dest.name} from {existing / 1048576:.1f} MB", flush=True)
            next_mark = ((got // (25 * 1024 * 1024)) + 1) * 25 * 1024 * 1024
            mode = "ab" if resumed else "wb"
            with tmp.open(mode) as f:
                while True:
                    chunk = resp.read(262144)
                    if not chunk:
                        break
                    f.write(chunk)
                    got += len(chunk)
                    if total > 10 * 1024 * 1024 and got >= next_mark:
                        dt = max(time.perf_counter() - t0, 0.01)
                        added_mb = (got - (existing if resumed else 0)) / 1048576
                        print(
                            f"    {dest.name}: {got / 1048576:.1f}/{total / 1048576:.1f} MB "
                            f"({got / total * 100:.0f}%, {added_mb / dt:.2f} MB/s)",
                            flush=True,
                        )
                        next_mark += 25 * 1024 * 1024
        tmp.replace(dest)
        dt = max(time.perf_counter() - t0, 0.01)
        print(f"  [done] {dest.name}: {dest.stat().st_size / 1048576:.2f} MB in {dt:.1f}s", flush=True)
        return True
    except urllib.error.HTTPError as exc:
        if exc.code == 416 and tmp.exists():
            tmp.replace(dest)
            return True
        if exc.code == 404 and not required:
            return False
        raise


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: download_model.py <repo_id>", file=sys.stderr)
        return 2
    model_id = sys.argv[1]
    out_dir = CACHE_ROOT / model_id.replace("/", "__")
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"Downloading {model_id} -> {out_dir}", flush=True)
    for fname in FILES:
        url = f"https://huggingface.co/{model_id}/resolve/main/{fname}"
        required = fname in ("config.json", "pytorch_model.bin")
        download_file(url, out_dir / fname, required=required)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
