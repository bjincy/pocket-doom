#!/usr/bin/env python3
"""Assemble the byte-identical static site for GitHub Pages."""
import base64
import hashlib
import io
import json
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
manifest = json.loads((ROOT / "deploy" / "manifest.json").read_text())
out = Path(sys.argv[1]).resolve()
if out.exists():
    shutil.rmtree(out)
out.mkdir(parents=True)

wad = None
for entry in manifest["files"]:
    path = entry["path"]
    kind = entry["kind"]
    if kind == "text":
        data = (ROOT / path).read_bytes()
    elif kind == "base64":
        encoded = "".join((ROOT / chunk).read_text(encoding="ascii") for chunk in entry["chunks"])
        data = base64.b64decode("".join(encoded.split()), validate=True)
    elif kind == "freedoom":
        if len(sys.argv) > 2:
            archive = Path(sys.argv[2]).read_bytes()
        else:
            last = None
            for attempt in range(4):
                try:
                    req = urllib.request.Request(manifest["freedoom_url"], headers={"User-Agent": "pocket-doom-deploy"})
                    with urllib.request.urlopen(req, timeout=120) as response:
                        archive = response.read()
                    break
                except Exception as exc:
                    last = exc
                    print(f"Download attempt {attempt + 1} failed: {exc}", file=sys.stderr)
            else:
                raise SystemExit(f"Could not download Freedoom: {last}")
        with zipfile.ZipFile(io.BytesIO(archive)) as z:
            data = z.read("freedoom-0.13.0/freedoom1.wad")
    else:
        raise SystemExit(f"Unknown kind: {kind}")
    digest = hashlib.sha256(data).hexdigest()
    if digest != entry["sha256"] or len(data) != entry["size"]:
        raise SystemExit(f"Checksum mismatch for {path}: {digest}")
    dest = out / path
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)

print(f"Assembled and verified {len(manifest['files'])} files in {out}")
