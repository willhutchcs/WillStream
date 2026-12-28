"""Create smaller dynamically-quantized INT8 ONNX variants for Willblock sport models.

Requires: pip install onnxruntime onnx
Outputs: willblock/<sport>_vs_ad.int8.onnx (basketball: willblock/nba_vs_ad.int8.onnx)
The app's resolver prefers `*.int8.onnx` when present."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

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


def main():
    parser = argparse.ArgumentParser(description="Quantize Willblock ONNX models to INT8.")
    parser.add_argument("--app-root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--sports", nargs="*", default=SPORTS)
    args = parser.parse_args()
    try:
        from onnxruntime.quantization import quantize_dynamic, QuantType
    except Exception as exc:
        print(
            "onnxruntime is required for quantization. Install with: pip install onnxruntime onnx\n"
            f"Import error: {exc}",
            file=sys.stderr,
        )
        sys.exit(1)

    wb = args.app_root / "willblock"
    for sport in args.sports:
        src = wb / ("nba_vs_ad.onnx" if sport == "basketball" else f"{sport}_vs_ad.onnx")
        if not src.is_file():
            print(f"skip {sport}: {src} not found")
            continue
        dst = src.with_suffix(".int8.onnx")
        quantize_dynamic(
            model_input=str(src),
            model_output=str(dst),
            weight_type=QuantType.QInt8,
        )
        if not dst.is_file() or dst.stat().st_size == 0:
            raise RuntimeError(f"Quantization produced no output for {sport}")
        print(f"{sport}: {src.stat().st_size / 1e6:.1f} MB -> {dst.stat().st_size / 1e6:.1f} MB ({dst})")


if __name__ == "__main__":
    main()
