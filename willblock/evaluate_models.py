"""Evaluate Willblock model checkpoints with a deterministic video-grouped split,
calibration/ECE, and optional hard-negative screen tests. Updates model_manifest.json."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

import torch
import torch.nn as nn
from torch.utils.data import DataLoader
from torchvision import models, transforms

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from retrain import (  # noqa: E402
    collect_samples,
    evaluate_split,
    normalize_sport_name,
    split_samples_video_grouped,
    MistakeDataset,
)

SPORTS = [
    "basketball",
    "soccer",
    "american_football",
    "baseball",
    "hockey",
    "tennis",
    "combat_sports",
    "motorsports",
    "golf",
    "cricket",
    "rugby",
    "volleyball",
    "darts",
    "snooker",
    "esports",
    "cycling",
]


def collect_hard_negatives(data_dir: Path, sport: str):
    """Optional labeled non-game screen folders:
    data_dir/<sport>/eval_hard_negatives/{game,ad} (frames expected to be labeled
    game/ad respectively, e.g. menu screens, replays, popups, ad wipes)."""
    root = data_dir / sport / "eval_hard_negatives"
    samples = []
    for label, sub in ((0, "ad"), (1, "game")):
        folder = root / sub
        if folder.is_dir():
            for p in sorted(folder.iterdir()):
                if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                    samples.append((p, label))
    return samples


def resolve_weights(app_root: Path, sport: str) -> Path:
    if sport == "basketball":
        candidate = app_root / "willblock" / "Willblock-main" / "nba_vs_ad.pth"
    else:
        candidate = app_root / "willblock" / "models" / f"{sport}_vs_ad.pth"
    return candidate


def evaluate_sport(app_root: Path, data_dir: Path, sport: str, val_ratio: float, device: torch.device) -> dict | None:
    sport_id = normalize_sport_name(sport)
    weights = resolve_weights(app_root, sport_id)
    if not weights.is_file():
        print(f"skip {sport_id}: weights not found at {weights}")
        return None
    samples, _, _ = collect_samples(data_dir, sport_id)
    if not samples:
        print(f"skip {sport_id}: no dataset frames in {data_dir}")
        return None
    if len({label for _, label in samples}) < 2:
        print(f"skip {sport_id}: grouped evaluation needs both game and ad frames")
        return None
    _, val_samples, split_strategy = split_samples_video_grouped(samples, val_ratio=val_ratio)
    if not val_samples or len({label for _, label in val_samples}) < 2:
        print(f"skip {sport_id}: validation split does not contain both classes")
        return None

    model = models.resnet18()
    model.fc = nn.Linear(model.fc.in_features, 2)
    state = torch.load(weights, map_location="cpu", weights_only=True)
    model.load_state_dict(state)
    model.to(device)

    eval_tf = transforms.Compose([
        transforms.Resize((224, 224)),
        transforms.ToTensor(),
    ])
    loader = DataLoader(MistakeDataset(val_samples, eval_tf), batch_size=32, shuffle=False)
    metrics = evaluate_split(model, loader, device)

    hard_negatives = collect_hard_negatives(data_dir, sport_id)
    hard_metrics = None
    if hard_negatives:
        hn_loader = DataLoader(MistakeDataset(hard_negatives, eval_tf), batch_size=32, shuffle=False)
        hard_metrics = evaluate_split(model, hn_loader, device)

    report = {
        "sport": sport_id,
        "evaluatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "weights": str(weights.relative_to(app_root)) if weights.is_relative_to(app_root) else str(weights),
        "splitStrategy": split_strategy,
        "valSamples": metrics["samples"],
        "accuracy": metrics["accuracy"],
        "precision": metrics["precision"],
        "recall": metrics["recall"],
        "falsePositiveRate": metrics["falsePositiveRate"],
        "ece": metrics["ece"],
        "hardNegatives": hard_metrics,
        "caveat": (
            "Video-grouped split metrics are only unbiased if the evaluated weights were trained "
            "without the validation groups. Original auto-trained models may have seen these frames "
            "during training; use retrain.py for leak-free validation metrics."
        ),
    }
    reports_dir = app_root / "willblock" / "model_reports"
    reports_dir.mkdir(parents=True, exist_ok=True)
    report_path = reports_dir / f"{sport_id}.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    manifest_path = app_root / "willblock" / "model_manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else {}
    except Exception:
        manifest = {}
    manifest.setdefault("schemaVersion", 1)
    manifest.setdefault("models", {})
    manifest.setdefault("backups", {})
    manifest.setdefault("history", [])
    entry = manifest["models"].setdefault(sport_id, {"sport": sport_id})
    onnx_candidates = [
        app_root / "willblock" / ("nba_vs_ad.int8.onnx" if sport_id == "basketball" else f"{sport_id}_vs_ad.int8.onnx"),
        app_root / "willblock" / ("nba_vs_ad.onnx" if sport_id == "basketball" else f"{sport_id}_vs_ad.onnx"),
    ]
    onnx_path = next((p for p in onnx_candidates if p.is_file()), None)
    if onnx_path is not None:
        import hashlib
        entry["onnxPath"] = str(onnx_path.relative_to(app_root))
        entry["onnxBytes"] = onnx_path.stat().st_size
        entry["onnxSha256"] = hashlib.sha256(onnx_path.read_bytes()).hexdigest()
    entry["videoGroupedEval"] = {
        "evaluatedAt": report["evaluatedAt"],
        "splitStrategy": split_strategy,
        "valSamples": metrics["samples"],
        "accuracy": metrics["accuracy"],
        "precision": metrics["precision"],
        "recall": metrics["recall"],
        "falsePositiveRate": metrics["falsePositiveRate"],
        "ece": metrics["ece"],
        "hardNegatives": hard_metrics,
        "reportPath": str(report_path.relative_to(app_root)),
    }
    manifest["updatedAt"] = report["evaluatedAt"]
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    print(
        f"{sport_id}: val={metrics['accuracy']:.3f} "
        f"fpr={metrics['falsePositiveRate']:.3f} ece={metrics['ece']:.3f} "
        f"samples={metrics['samples']} split={split_strategy}"
    )
    return report


def main():
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Evaluate Willblock models with grouped validation & calibration.")
    parser.add_argument("--app-root", type=Path, default=root)
    parser.add_argument("--data-dir", type=Path, default=root / "willblock" / "auto_datasets")
    parser.add_argument("--sports", nargs="*", default=SPORTS)
    parser.add_argument("--val-ratio", type=float, default=0.2)
    args = parser.parse_args()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    results = []
    for sport in args.sports:
        try:
            report = evaluate_sport(args.app_root, args.data_dir, sport, args.val_ratio, device)
            if report:
                results.append(report)
        except Exception as exc:
            print(f"error {sport}: {exc}", file=sys.stderr)
    print(f"Evaluated {len(results)} model(s). Reports written to willblock/model_reports/.")


if __name__ == "__main__":
    main()
