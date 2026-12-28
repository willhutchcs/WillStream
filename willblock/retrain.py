"""Fine-tune Willblock ResNet18 on logged mistakes (training_data/ad & training_data/game)
and export updated ONNX weights atomically for WillStream.

Validation uses a deterministic video/session-grouped split so frames from the same
source video do not leak between training and validation. Metrics include accuracy,
false-positive rate, and expected calibration error (ECE)."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

import torch
import torch.nn as nn
from PIL import Image
from torch.utils.data import DataLoader, Dataset
from torchvision import models, transforms

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


class MistakeDataset(Dataset):
    """Loads labeled samples as (path, label)."""

    def __init__(self, samples: list[tuple[Path, int]], transform):
        self.samples = samples
        self.transform = transform

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int):
        img_path, label = self.samples[idx]
        with Image.open(img_path) as img:
            rgb = img.convert("RGB")
            return self.transform(rgb), label


def normalize_sport_name(sport: str) -> str:
    raw = str(sport or "basketball").strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {"nba": "basketball", "football": "soccer", "futbol": "soccer", "nfl": "american_football"}
    return aliases.get(raw, raw or "basketball")


def _collect_dir(samples: list[tuple[Path, int]], dir_path: Path, label: int) -> int:
    count = 0
    if not dir_path.is_dir():
        return 0
    for p in sorted(dir_path.iterdir()):
        if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
            samples.append((p, label))
            count += 1
    return count


def collect_samples(data_dir: Path, sport: str = "basketball") -> tuple[list[tuple[Path, int]], int, int]:
    """Collect shared ad samples plus sport-specific game samples."""
    sport_id = normalize_sport_name(sport)
    samples: list[tuple[Path, int]] = []
    seen: set[Path] = set()

    def add_dir(dir_path: Path, label: int) -> int:
        before = len(samples)
        if dir_path in seen:
            return 0
        seen.add(dir_path)
        _collect_dir(samples, dir_path, label)
        return len(samples) - before

    ad_count = add_dir(data_dir / "ad", 0)
    if sport_id != "basketball":
        ad_count += add_dir(data_dir / sport_id / "ad", 0)

    if sport_id == "basketball":
        game_count = add_dir(data_dir / "game", 1)
        game_count += add_dir(data_dir / "basketball" / "game", 1)
    else:
        game_count = add_dir(data_dir / sport_id / "game", 1)

    return samples, game_count, ad_count


def sample_group_id(path: Path) -> str:
    """Best-effort source-video/session identifier used for grouped splits.

    Auto-extracted frames use `<videoId>_<frameDigits>.jpg`; live mistake captures
    use an ISO timestamp prefix (`YYYY-MM-DDTHH...`), so group by capture hour.
    """
    stem = path.stem
    head, _, tail = stem.rpartition("_")
    if head and tail.isdigit():
        return head
    if len(stem) >= 13 and stem[4:5] == "-" and stem[10:11] == "T":
        return stem[:13]
    return stem


def split_samples_video_grouped(
    samples: list[tuple[Path, int]], val_ratio: float = 0.2
) -> tuple[list[tuple[Path, int]], list[tuple[Path, int]], str]:
    """Deterministic grouped train/val split (roughly val_ratio of groups)."""
    val_ratio = min(0.45, max(0.05, float(val_ratio)))
    train_samples: list[tuple[Path, int]] = []
    val_samples: list[tuple[Path, int]] = []

    for label in (0, 1):
        class_samples = [s for s in samples if s[1] == label]
        if not class_samples:
            continue
        groups: dict[str, list[tuple[Path, int]]] = {}
        for item in class_samples:
            groups.setdefault(sample_group_id(item[0]), []).append(item)
        group_keys = sorted(
            groups.keys(),
            key=lambda g: hashlib.sha256(f"{label}:{g}".encode("utf-8")).hexdigest(),
        )
        if len(group_keys) >= 2:
            n_val_groups = max(1, int(round(len(group_keys) * val_ratio)))
            n_val_groups = min(n_val_groups, len(group_keys) - 1)
            val_keys = set(group_keys[-n_val_groups:])
            for key in group_keys:
                (val_samples if key in val_keys else train_samples).extend(groups[key])
        else:
            # Single session: keep it in training; evaluation falls back below.
            train_samples.extend(class_samples)

    labels_in_val = {label for _, label in val_samples}
    labels_in_train = {label for _, label in train_samples}
    if not val_samples or labels_in_val != labels_in_train:
        # Small datasets (<2 sessions/class): deterministic per-class holdout.
        train_samples, val_samples = [], []
        for label in (0, 1):
            class_samples = sorted(
                [s for s in samples if s[1] == label],
                key=lambda item: hashlib.sha256(str(item[0]).encode("utf-8")).hexdigest(),
            )
            if not class_samples:
                continue
            n_val = max(1, int(round(len(class_samples) * val_ratio))) if len(class_samples) >= 2 else 0
            val_samples.extend(class_samples[-n_val:] if n_val else [])
            train_samples.extend(class_samples[:-n_val] if n_val else class_samples)
        return train_samples, val_samples, "file-fallback"

    return train_samples, val_samples, "video-grouped"


def resolve_base_weights(weights_path: Path) -> Path:
    if weights_path.is_file():
        return weights_path
    candidates = [
        weights_path.parent / "Willblock-main" / "nba_vs_ad.pth",
        weights_path.parent.parent / "Willblock-main" / "nba_vs_ad.pth",
        weights_path.parent.parent / "nba_vs_ad.pth",
    ]
    for fallback in candidates:
        if fallback.is_file():
            return fallback
    raise FileNotFoundError(f"Base weights not found at {weights_path} (or Willblock-main/nba_vs_ad.pth)")


def softmax_pair(logits: torch.Tensor) -> torch.Tensor:
    return torch.softmax(logits, dim=1)


def expected_calibration_error(probs: torch.Tensor, labels: torch.Tensor, bins: int = 10) -> float:
    """Expected calibration error using max-probability confidence bins."""
    if probs.numel() == 0:
        return 0.0
    confidences, predictions = torch.max(probs, dim=1)
    correct = (predictions == labels).float()
    ece = 0.0
    total = float(labels.numel())
    for bin_idx in range(bins):
        lo = bin_idx / bins
        hi = (bin_idx + 1) / bins
        mask = (confidences > lo) & (confidences <= hi)
        count = int(mask.sum().item())
        if count == 0:
            continue
        bin_acc = float(correct[mask].mean().item())
        bin_conf = float(confidences[mask].mean().item())
        ece += (count / total) * abs(bin_acc - bin_conf)
    return round(ece, 4)


def evaluate_split(model: nn.Module, loader: DataLoader, device: torch.device) -> dict:
    model.eval()
    all_probs: list[torch.Tensor] = []
    all_labels: list[torch.Tensor] = []
    with torch.no_grad():
        for imgs, labels in loader:
            logits = model(imgs.to(device)).cpu()
            all_probs.append(softmax_pair(logits))
            all_labels.append(labels.cpu())
    if not all_probs:
        return {
            "samples": 0,
            "accuracy": 0.0,
            "precision": 0.0,
            "recall": 0.0,
            "falsePositiveRate": 0.0,
            "ece": 0.0,
        }
    probs = torch.cat(all_probs, dim=0)
    labels = torch.cat(all_labels, dim=0)
    preds = probs.argmax(dim=1)
    tp = int(((preds == 1) & (labels == 1)).sum().item())
    tn = int(((preds == 0) & (labels == 0)).sum().item())
    fp = int(((preds == 1) & (labels == 0)).sum().item())
    fn = int(((preds == 0) & (labels == 1)).sum().item())
    total = max(1, len(labels))
    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    fpr = fp / max(1, fp + tn)
    return {
        "samples": int(len(labels)),
        "accuracy": round((tp + tn) / total, 4),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "falsePositiveRate": round(fpr, 4),
        "ece": expected_calibration_error(probs, labels),
    }


def retrain_and_export(
    data_dir: Path,
    weights_path: Path,
    onnx_path: Path,
    epochs: int = 6,
    lr: float = 1e-4,
    anchor_lambda: float = 1e-3,
    sport: str = "basketball",
    val_ratio: float = 0.2,
) -> dict:
    sport_id = normalize_sport_name(sport)
    samples, game_count, ad_count = collect_samples(data_dir, sport_id)
    if not samples:
        raise ValueError(f"No training screenshots found in {data_dir} for {sport_id}")
    if sport_id != "basketball" and game_count == 0:
        raise ValueError(f"No {sport_id} game screenshots found in {data_dir / sport_id / 'game'}")

    if weights_path.exists():
        backup_path = weights_path.with_suffix(".backup.pth")
        if not backup_path.exists():
            shutil.copy2(weights_path, backup_path)
    source_weights_path = resolve_base_weights(weights_path)

    train_samples, val_samples, split_strategy = split_samples_video_grouped(samples, val_ratio=val_ratio)
    if not train_samples:
        train_samples = samples
        split_strategy = "training-only"
    if not val_samples:
        val_samples = train_samples
        split_strategy = f"{split_strategy}-in-sample"

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    # Match willblock.py and bitmapBgraToNchwRgb: Resize(224,224) + ToTensor() in [0, 1] RGB
    train_tf = transforms.Compose(
        [
            transforms.Resize((224, 224)),
            transforms.RandomHorizontalFlip(p=0.5),
            transforms.ColorJitter(brightness=0.12, contrast=0.12, saturation=0.08),
            transforms.ToTensor(),
        ]
    )
    eval_tf = transforms.Compose(
        [
            transforms.Resize((224, 224)),
            transforms.ToTensor(),
        ]
    )

    dataset = MistakeDataset(train_samples, train_tf)
    val_dataset = MistakeDataset(val_samples, eval_tf)
    batch_size = min(16, max(1, len(dataset)))
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=True)
    val_loader = DataLoader(val_dataset, batch_size=batch_size, shuffle=False)

    model = models.resnet18()
    model.fc = nn.Linear(model.fc.in_features, 2)
    state_dict = torch.load(source_weights_path, map_location="cpu", weights_only=True)
    model.load_state_dict(state_dict)
    model.to(device)

    # Freeze stem & early stages; fine-tune high-level layers + classifier head safely
    for name, param in model.named_parameters():
        trainable = name.startswith(("layer3.", "layer4.", "fc."))
        param.requires_grad = trainable

    anchor_params = {
        name: param.detach().clone()
        for name, param in model.named_parameters()
        if param.requires_grad
    }

    train_game = sum(1 for _, label in train_samples if label == 1)
    train_ad = sum(1 for _, label in train_samples if label == 0)
    if train_ad > 0 and train_game > 0:
        total = train_ad + train_game
        w_ad = min(4.0, max(0.25, total / (2.0 * train_ad)))
        w_game = min(4.0, max(0.25, total / (2.0 * train_game)))
        class_weights = torch.tensor([w_ad, w_game], dtype=torch.float32, device=device)
        criterion = nn.CrossEntropyLoss(weight=class_weights)
    else:
        criterion = nn.CrossEntropyLoss()

    optimizer = torch.optim.AdamW(
        [p for p in model.parameters() if p.requires_grad],
        lr=lr,
        weight_decay=1e-2,
    )

    final_loss = 0.0
    model.train()
    for _ in range(max(1, epochs)):
        epoch_loss = 0.0
        steps = 0
        for imgs, labels in loader:
            imgs = imgs.to(device)
            labels = labels.to(device)
            optimizer.zero_grad()
            logits = model(imgs)
            ce_loss = criterion(logits, labels)

            anchor_loss = torch.tensor(0.0, device=device)
            if anchor_lambda > 0:
                for name, param in model.named_parameters():
                    if param.requires_grad:
                        anchor_loss = anchor_loss + torch.sum((param - anchor_params[name]) ** 2)

            loss = ce_loss + anchor_lambda * anchor_loss
            loss.backward()
            optimizer.step()
            epoch_loss += float(ce_loss.item())
            steps += 1
        final_loss = epoch_loss / max(1, steps)

    train_metrics = evaluate_split(model, DataLoader(MistakeDataset(train_samples, eval_tf), batch_size=batch_size, shuffle=False), device)
    val_metrics = evaluate_split(model, val_loader, device)

    model.cpu()
    weights_path.parent.mkdir(parents=True, exist_ok=True)
    onnx_path.parent.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), weights_path)

    tmp_onnx = onnx_path.with_suffix(".onnx.tmp")
    dummy_input = torch.randn(1, 3, 224, 224)
    torch.onnx.export(
        model,
        dummy_input,
        tmp_onnx,
        dynamo=False,
        opset_version=17,
        input_names=["input"],
        output_names=["logits"],
    )
    tmp_onnx.replace(onnx_path)

    return {
        "ok": True,
        "sport": sport_id,
        "samplesUsed": len(train_samples),
        "totalSamples": len(samples),
        "valSamples": val_metrics["samples"],
        "gameCount": game_count,
        "adCount": ad_count,
        "epochs": max(1, epochs),
        "finalLoss": round(final_loss, 4),
        "trainAcc": train_metrics["accuracy"],
        "valAcc": val_metrics["accuracy"],
        "valPrecision": val_metrics["precision"],
        "valRecall": val_metrics["recall"],
        "valFalsePositiveRate": val_metrics["falsePositiveRate"],
        "valEce": val_metrics["ece"],
        "splitStrategy": split_strategy,
        "weightsPath": str(weights_path),
        "onnxPath": str(onnx_path),
        "onnxBytes": onnx_path.stat().st_size,
        "device": str(device),
    }


def main():
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Fine-tune Willblock model on mistake screenshots.")
    parser.add_argument("--data-dir", type=Path, default=root / "training_data")
    parser.add_argument("--weights", type=Path, default=root / "Willblock-main" / "nba_vs_ad.pth")
    parser.add_argument("--onnx", type=Path, default=root / "nba_vs_ad.onnx")
    parser.add_argument("--epochs", type=int, default=6)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--sport", type=str, default="basketball")
    parser.add_argument("--val-ratio", type=float, default=0.2)
    args = parser.parse_args()

    try:
        result = retrain_and_export(
            data_dir=args.data_dir,
            weights_path=args.weights,
            onnx_path=args.onnx,
            epochs=args.epochs,
            lr=args.lr,
            sport=args.sport,
            val_ratio=args.val_ratio,
        )
        print(f"RETRAIN_RESULT={json.dumps(result)}")
    except Exception as exc:
        err = {"ok": False, "error": str(exc)}
        print(f"RETRAIN_RESULT={json.dumps(err)}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
