"""CLI prediction interface for ForgeFlow C vulnerability risk prediction."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import joblib

SRC_DIR = Path(__file__).resolve().parent
ML_ROOT = SRC_DIR.parent
V21_SRC_DIR = ML_ROOT / "v2_1" / "src"
V22_SRC_DIR = ML_ROOT / "v2_2" / "src"
for _path in (SRC_DIR, V21_SRC_DIR, V22_SRC_DIR):
    if _path.is_dir() and str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

ARTIFACTS_DIR = ML_ROOT / "artifacts"
DEFAULT_PIPELINE_PATH = ARTIFACTS_DIR / "code_risk_pipeline.joblib"
DEFAULT_METADATA_PATH = ARTIFACTS_DIR / "model_metadata.json"

MAX_CODE_CHARS = 100_000


def fail(message: str, exit_code: int = 1) -> int:
    print(message, file=sys.stderr)
    return exit_code


def resolve_artifact_paths(artifact_dir_arg: str | None) -> tuple[Path, Path]:
    raw_dir = artifact_dir_arg or os.environ.get("FORGEFLOW_ML_ARTIFACT_DIR")
    if not raw_dir:
        return DEFAULT_PIPELINE_PATH, DEFAULT_METADATA_PATH
    candidate_dir = Path(raw_dir)
    if not candidate_dir.is_absolute():
        candidate_dir = (ARTIFACTS_DIR / candidate_dir).resolve()
    else:
        candidate_dir = candidate_dir.resolve()
    artifacts_root = ARTIFACTS_DIR.resolve()
    if artifacts_root not in candidate_dir.parents and candidate_dir != artifacts_root:
        raise ValueError("Artifact directory must reside inside ml/artifacts.")
    return candidate_dir / "code_risk_pipeline.joblib", candidate_dir / "model_metadata.json"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--artifact-dir", default=None)
    args, _ = parser.parse_known_args(argv)

    try:
        pipeline_path, metadata_path = resolve_artifact_paths(args.artifact_dir)
    except ValueError as exc:
        return fail(str(exc))

    if not pipeline_path.is_file():
        return fail(f"Trained model artifact not found at {pipeline_path}.")

    raw_input = sys.stdin.read()
    if not raw_input or not raw_input.strip():
        return fail("No JSON input received on stdin.")

    if len(raw_input) > MAX_CODE_CHARS + 4096:
        return fail("Input payload exceeds maximum allowed size.")

    try:
        payload = json.loads(raw_input)
    except json.JSONDecodeError as exc:
        return fail(f"Invalid JSON input: {exc}")

    if not isinstance(payload, dict):
        return fail("Input JSON must be an object containing a 'code' field.")

    code = payload.get("code")
    if not isinstance(code, str) or not code.strip():
        return fail("Field 'code' must be a non-empty string.")

    if len(code) > MAX_CODE_CHARS:
        return fail(f"C code snippet exceeds maximum length of {MAX_CODE_CHARS} characters.")

    normalized_code = code.replace("\r\n", "\n")

    model_version = "1.0.0"
    if metadata_path.is_file():
        try:
            metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
            model_version = str(metadata.get("model_version") or model_version)
        except Exception as exc:  # noqa: BLE001
            print(f"Warning: unable to read model_metadata.json: {exc}", file=sys.stderr)

    pipeline = joblib.load(pipeline_path)

    if hasattr(pipeline, "explain_single"):
        response = pipeline.explain_single(normalized_code, model_version=model_version)
    else:
        probs = pipeline.predict_proba([normalized_code])[0]
        predicted_class = int(pipeline.predict([normalized_code])[0])
        secure_prob = round(float(probs[0]), 4)
        insecure_prob = round(float(probs[1]), 4)
        prediction_label = "potentially_insecure" if predicted_class == 1 else "secure"
        response = {
            "prediction": prediction_label,
            "predicted_class": predicted_class,
            "secure_probability": secure_prob,
            "insecure_probability": insecure_prob,
            "model_version": model_version,
        }

    sys.stdout.write(json.dumps(response))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
