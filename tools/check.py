#!/usr/bin/env python3
"""Check the data files. Usage: python3 tools/check.py [data|demo]"""
import json, pathlib, sys

root = pathlib.Path(__file__).resolve().parent.parent / (sys.argv[1] if len(sys.argv) > 1 else "data")
errors = []

def read(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        errors.append(f"{path}: {e}")
        return {}

manifest = read(root / "manifest.json")
versions = {v["id"]: v for v in manifest.get("versions", [])}

def squash(text):  # ignore only differences in spacing and line breaks
    return "".join(text.split())

for folder in sorted((root / "text").glob("*")):
    units = {u["id"] for u in read(root / "units" / f"{folder.name}.json").get("units", [])}
    for f in sorted(folder.glob("*.json")):
        if f.stem not in versions:
            errors.append(f"{f}: '{f.stem}' is not listed in manifest.json")
        doc = read(f)
        segments = doc.get("segments", [])
        for n, s in enumerate(segments, 1):
            for u in s.get("units", []):
                if u not in units:
                    errors.append(f"{f} segment {n}: unknown unit {u}")
                if u in doc.get("absent", []):
                    errors.append(f"{f} segment {n}: unit {u} is linked but also marked absent")
            if s.get("units") and s.get("status") not in ("draft", "checked"):
                errors.append(f"{f} segment {n}: status must be draft or checked")
        source = root / "source" / folder.name / f"{f.stem}.txt"
        if not source.exists():
            errors.append(f"{f}: missing original text {source}")
        elif squash(source.read_text(encoding="utf-8")) != squash("".join(s.get("text", "") for s in segments)):
            errors.append(f"{f}: text differs from the original in {source}")
        v = versions.get(f.stem, {})
        for field in ("source", "terms"):
            if not v.get(field):
                errors.append(f"manifest.json: {f.stem} has no '{field}'")

print("\n".join(errors) or f"OK: {root.name} passes all checks")
sys.exit(1 if errors else 0)
