"""Fine-tune Willblock ResNet18 on logged mistakes (training_data/ad & training_data/game)
and export updated ONNX weights atomically for WillStream."""

from __future__ import annotations

import argparse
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
    """Loads labeled samples from training_data/ad (0) and training_data/game (1)."""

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


def collect_samples(data_dir: Path) -> tuple[list[tuple[Path, int]], int, int]:
    samples: list[tuple[Path, int]] = []
    ad_dir = data_dir / "ad"
    game_dir = data_dir / "game"
    ad_count = 0
    game_count = 0

    if ad_dir.is_dir():
        for p in sorted(ad_dir.iterdir()):
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                samples.append((p, 0))
                ad_count += 1

    if game_dir.is_dir():
        for p in sorted(game_dir.iterdir()):
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                samples.append((p, 1))
                game_count += 1

    return samples, game_count, ad_count


def resolve_base_weights(weights_path: Path) -> Path:
    if weights_path.is_file():
        return weights_path
    fallback = weights_path.parent / "Willblock-main" / "nba_vs_ad.pth"
    if fallback.is_file():
        return fallback
    raise FileNotFoundError(f"Base weights not found at {weights_path}")


def retrain_and_export(
    data_dir: Path,
    weights_path: Path,
    onnx_path: Path,
    epochs: int = 6,
    lr: float = 1e-4,
    anchor_lambda: float = 1e-3,
) -> dict:
    samples, game_count, ad_count = collect_samples(data_dir)
    if not samples:
        raise ValueError(f"No training screenshots found in {data_dir}")

    weights_path = resolve_base_weights(weights_path)
    backup_path = weights_path.with_suffix(".backup.pth")
    if not backup_path.exists():
        shutil.copy2(weights_path, backup_path)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    # Match willblock.py and bitmapBgraToNchwRgb: Resize(224,224) + ToTensor() in [0, 1] RGB
    train_tf = transforms.Compose(
        [
            transforms.Resize((224, 224)),
            transforms.RandomHorizontalFlip(p=0.5),
            transforms.ToTensor(),
        ]
    )
    eval_tf = transforms.Compose(
        [
            transforms.Resize((224, 224)),
            transforms.ToTensor(),
        ]
    )

    dataset = MistakeDataset(samples, train_tf)
    eval_dataset = MistakeDataset(samples, eval_tf)
    batch_size = min(16, max(1, len(dataset)))
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=True)
    eval_loader = DataLoader(eval_dataset, batch_size=batch_size, shuffle=False)

    model = models.resnet18()
    model.fc = nn.Linear(model.fc.in_features, 2)
    state_dict = torch.load(weights_path, map_location="cpu", weights_only=True)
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

    if ad_count > 0 and game_count > 0:
        total = ad_count + game_count
        w_ad = min(4.0, max(0.25, total / (2.0 * ad_count)))
        w_game = min(4.0, max(0.25, total / (2.0 * game_count)))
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

    model.eval()
    model.cpu()
    correct = 0
    with torch.no_grad():
        for imgs, labels in eval_loader:
            preds = model(imgs).argmax(dim=1)
            correct += int((preds == labels).sum().item())
    train_acc = correct / len(eval_dataset)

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
        "samplesUsed": len(samples),
        "gameCount": game_count,
        "adCount": ad_count,
        "epochs": max(1, epochs),
        "finalLoss": round(final_loss, 4),
        "trainAcc": round(train_acc, 4),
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
    args = parser.parse_args()

    try:
        result = retrain_and_export(
            data_dir=args.data_dir,
            weights_path=args.weights,
            onnx_path=args.onnx,
            epochs=args.epochs,
            lr=args.lr,
        )
        print(f"RETRAIN_RESULT={json.dumps(result)}")
    except Exception as exc:
        err = {"ok": False, "error": str(exc)}
        print(f"RETRAIN_RESULT={json.dumps(err)}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
