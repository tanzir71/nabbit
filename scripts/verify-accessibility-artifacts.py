"""Independently decode and verify completed accessibility evidence.

The browser runner checks bundle assets while it owns the preview. This script
checks the preserved manifest, current audit sources, every device-size raster,
and the full Cartesian matrix without changing a capture or a report.
"""
import argparse
import collections
import hashlib
import gzip
import itertools
import json
from pathlib import Path

from PIL import Image


def sha(data):
    return hashlib.sha256(data).hexdigest()


def contrast(foreground, background):
    blended = [fg * foreground[3] + bg * (1 - foreground[3])
               for fg, bg in zip(foreground[:3], background, strict=True)]
    def luminance(channels):
        linear = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
                  for v in (channel / 255 for channel in channels)]
        return sum(a * b for a, b in zip(linear, (0.2126, 0.7152, 0.0722), strict=True))
    a, b = luminance(blended), luminance(background)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)


def verify(path, root):
    raw = path.read_bytes()
    if path.suffix == ".gz":
        raw = gzip.decompress(raw)
    report = json.loads(raw.decode("utf-8"))
    assert report["passed"], f"{path.name}: browser checks did not pass"
    assert all(report["integrity"].get(key) for key in (
        "buildUnchanged", "sourcesUnchanged", "assetsUnchanged")), "Run integrity changed"
    assert sha(report["buildSnapshot"]["manifestText"].encode("utf-8")) == report["buildManifestSha256"]
    for pin in report["sourcePins"]:
        source = (root / pin["file"]).resolve()
        assert source.is_relative_to(root), pin["file"]
        data = source.read_bytes()
        assert len(data) == pin["bytes"] and sha(data) == pin["sha256"], pin["file"]
    results = report["results"]
    grouped = {}
    files = set()
    sizes = []
    incomplete = []
    for row in results:
        assert not row["issues"], row["name"]
        assert not row["axe"]["violations"], row["name"]
        options = row["axe"].get("toolOptions", {})
        assert not options.get("runOnly") and not options.get("exclude"), options
        assert not any(rule.get("enabled") is False for rule in options.get("rules", {}).values()), options
        if row["axe"]["incomplete"]:
            assert all(rule["id"] == "color-contrast" for rule in row["axe"]["incomplete"])
            reviews = row["axe"].get("contrastReviews", [])
            targets = [json.dumps(node["target"]) for rule in row["axe"]["incomplete"] for node in rule["nodes"]]
            assert collections.Counter(targets) == collections.Counter(json.dumps(review["target"]) for review in reviews)
            for review in reviews:
                ratio = contrast(review["foreground"], review["backdrop"]["color"])
                assert abs(ratio - review["contrastRatio"]) < 1e-9
                assert ratio >= review["requiredContrastRatio"] >= 4.5
                assert set(review["reasons"]) <= {"bgOverlap", "shortTextContent"}
                assert review["resolution"] and review["text"]
                assert all(sample["kind"] in ("text-surface", "opaque-cover") and
                           len(sample["surface"]["color"]) == 3 for sample in review["occlusionSamples"])
            incomplete.append({"name": row["name"], "theme": row["theme"], "scale": row["scale"],
                               "motion": row["motion"], "nodesReviewed": len(reviews),
                               "minimumContrast": min(review["contrastRatio"] for review in reviews)})
        assert not row["keyboard"]["problems"], row["name"]
        for sample in row["keyboard"]["visited"]:
            assert sample["active"] and not sample["active"]["ariaHidden"], row["name"]
            assert sample["indicator"]["withinViewport"], row["name"]
            assert sample["indicatorExposure"]["anyExposed"], row["name"]
        for icon in row["iconLabels"]:
            assert icon["ariaLabel"] and icon["ariaLabel"].strip(), row["name"]
        if row["motion"] == "reduce":
            assert row["motionAudit"]["preference"] and not row["motionAudit"]["issues"], row["name"]
        capture = row["capture"]
        file = (path.parent / capture["file"]).resolve()
        assert file.is_relative_to(path.parent.resolve()) and file not in files, capture["file"]
        files.add(file)
        data = file.read_bytes()
        assert len(data) == capture["bytes"] <= 300000, capture["file"]
        assert sha(data) == capture["sha256"] == capture["repeatSha256"], capture["file"]
        with Image.open(file) as picture:
            assert picture.format == "PNG"
            picture.verify()
        with Image.open(file) as picture:
            picture.load()
            viewport = row["appearance"]["viewport"]
            expected = (round(viewport["width"] * row["scale"]), round(viewport["height"] * row["scale"]))
            assert picture.size == expected and picture.mode in ("RGB", "RGBA"), capture["file"]
        sizes.append(len(data))
        grouped.setdefault(row["name"], set()).add((row["theme"], row["scale"], row["motion"]))
    expected_matrix = set(itertools.product(("light", "dark"), (1, 1.5), ("no-preference", "reduce")))
    assert all(matrix == expected_matrix for matrix in grouped.values()), "Every selected state needs all eight combinations"
    assert len(grouped) == report["selectedScenarios"]
    assert len(results) == len(grouped) * 8
    return {"report": path.name, "sha256": sha(path.read_bytes()), "originalJsonSha256": sha(raw), "states": len(grouped),
            "scenarioNames": sorted(grouped), "definedScenarios": report["definedScenarios"],
            "buildManifestSha256": report["buildManifestSha256"],
            "sourcePinsSha256": sha(json.dumps(report["sourcePins"], sort_keys=True).encode("utf-8")),
            "captures": len(files), "maximumPngBytes": max(sizes), "allRasterBytes": sum(sizes),
            "fullPillowDecode": True, "repeatedPixelsIdentical": True, "sourcePinsCurrent": True,
            "axeIncompleteResolved": incomplete}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", nargs="+", type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--full-app", action="store_true", help="Require disjoint reports covering the entire app registry")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    rows = [verify(path.resolve(), root) for path in args.reports]
    if args.full_app:
        names = [name for row in rows for name in row["scenarioNames"]]
        assert len(names) == len(set(names)), "App report partitions overlap"
        assert all(row["definedScenarios"] == len(names) for row in rows), "App registry coverage is incomplete"
        assert len({row["buildManifestSha256"] for row in rows}) == 1, "App partitions used different builds"
        assert len({row["sourcePinsSha256"] for row in rows}) == 1, "App partitions used different audit sources"
    with args.output.open("x", encoding="utf-8", newline="\n") as output:
        json.dump({"passed": True, "fullAppRegistry": args.full_app, "reports": rows}, output, ensure_ascii=False, indent=2)
        output.write("\n")
    print(f"Verified {sum(row['captures'] for row in rows)} fully decoded, repeated device-size captures.")


if __name__ == "__main__":
    main()
