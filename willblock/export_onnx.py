"""Convert the PyTorch ResNet18 Willblock model (nba_vs_ad.pth) to ONNX for WillStream."""

from pathlib import Path
import torch
from torchvision import models


def export_model():
    root = Path(__file__).resolve().parent
    weights_path = root / "Willblock-main" / "nba_vs_ad.pth"
    onnx_path = root / "nba_vs_ad.onnx"

    model = models.resnet18()
    model.fc = torch.nn.Linear(model.fc.in_features, 2)
    model.load_state_dict(torch.load(weights_path, map_location="cpu"))
    model.eval()

    dummy_input = torch.randn(1, 3, 224, 224)
    torch.onnx.export(
        model,
        dummy_input,
        onnx_path,
        dynamo=False,
        opset_version=17,
        input_names=["input"],
        output_names=["logits"],
    )
    print(f"Exported ONNX model to {onnx_path} ({onnx_path.stat().st_size} bytes)")


if __name__ == "__main__":
    export_model()
