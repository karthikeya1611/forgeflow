"""Run Phase 9 error analysis, Phase 7 hybrid check, and Phase 0 manifest integrity check."""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import time
import tracemalloc
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

ML_V21_SRC = Path(__file__).resolve().parent
ML_ROOT = ML_V21_SRC.parent.parent
REPO_ROOT = ML_ROOT.parent

if str(ML_V21_SRC) not in sys.path:
    sys.path.insert(0, str(ML_V21_SRC))

from ast_cfg_dfg import AST_CFG_DFG_FEATURE_NAMES, analyze_function_ast_cfg_dfg  # noqa: E402
from hybrid_analyzer import build_hybrid_triage_report  # noqa: E402


def verify_protection_manifest() -> dict:
    manifest_path = ML_ROOT / "v2_1" / "reports" / "phase0_protection_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    checked = 0
    mismatches = []
    for section, items in manifest.items():
        if not isinstance(items, dict):
            continue
        for name, info in items.items():
            if not (isinstance(info, dict) and "path" in info and "sha256" in info):
                continue
            p = Path(info["path"])
            if not p.is_absolute():
                p = REPO_ROOT / p
            if not p.exists():
                mismatches.append({"section": section, "name": name, "error": "MISSING"})
                continue
            actual = hashlib.sha256(p.read_bytes()).hexdigest()
            checked += 1
            if actual != info["sha256"]:
                mismatches.append(
                    {
                        "section": section,
                        "name": name,
                        "expected": info["sha256"][:16],
                        "actual": actual[:16],
                    }
                )
    return {"checked_files": checked, "mismatches": mismatches}


def run_error_analysis() -> dict:
    cand_dir = ML_ROOT / "artifacts" / "candidates" / "v2.1.0"
    pipe = joblib.load(cand_dir / "code_risk_pipeline.joblib")
    meta = json.loads((cand_dir / "model_metadata.json").read_text(encoding="utf-8"))
    thr = float(meta.get("decision_threshold", 0.44))

    def analyze_df(df: pd.DataFrame, name: str) -> dict:
        codes = df["func"].astype(str).tolist()
        vecs = [analyze_function_ast_cfg_dfg(c)[0] for c in codes]
        fdf = pd.DataFrame(vecs, columns=AST_CFG_DFG_FEATURE_NAMES)
        probs = pipe.predict_proba(codes)[:, 1]
        preds = (probs >= thr).astype(int)
        y = df["target"].astype(int).values
        outcome = np.where(
            (y == 1) & (preds == 1),
            "TP",
            np.where((y == 0) & (preds == 0), "TN", np.where((y == 0) & (preds == 1), "FP", "FN")),
        )
        adf = pd.DataFrame(
            {
                "y": y,
                "p": probs,
                "pred": preds,
                "outcome": outcome,
                "len_chars": df["func"].astype(str).str.len().values,
                "parse_err": fdf["parse_has_error"].values,
                "log_aborting_guards": fdf["log_aborting_guards"].values,
                "log_unguarded_ptr_derefs": fdf["log_unguarded_ptr_derefs"].values,
                "log_unguarded_copy_sink": fdf["log_unguarded_copy_sink"].values,
                "log_use_after_free_risk": fdf["log_use_after_free_risk"].values,
                "log_double_free_risk": fdf["log_double_free_risk"].values,
            }
        )
        q90 = float(adf["p"].quantile(0.9))
        q10 = float(adf["p"].quantile(0.1))
        grp = (
            adf.groupby("outcome")[
                [
                    "len_chars",
                    "parse_err",
                    "log_aborting_guards",
                    "log_unguarded_ptr_derefs",
                    "log_unguarded_copy_sink",
                    "log_use_after_free_risk",
                    "log_double_free_risk",
                    "p",
                ]
            ]
            .mean()
            .round(4)
            .to_dict(orient="index")
        )
        parse_err_mask = adf["parse_err"] == 1
        clean_mask = adf["parse_err"] == 0
        out = {
            "dataset": name,
            "n": int(len(adf)),
            "outcome_counts": {k: int(v) for k, v in adf["outcome"].value_counts().items()},
            "outcome_means": grp,
            "parse_error_count": int(parse_err_mask.sum()),
            "parse_error_acc": round(float((adf.loc[parse_err_mask, "y"] == adf.loc[parse_err_mask, "pred"]).mean()), 4)
            if parse_err_mask.any()
            else None,
            "clean_parse_count": int(clean_mask.sum()),
            "clean_parse_acc": round(float((adf.loc[clean_mask, "y"] == adf.loc[clean_mask, "pred"]).mean()), 4)
            if clean_mask.any()
            else None,
            "top_decile_insecure_precision": round(float(adf.loc[adf["p"] >= q90, "y"].mean()), 4),
            "bottom_decile_insecure_rate": round(float(adf.loc[adf["p"] <= q10, "y"].mean()), 4),
        }
        if "cwe" in df.columns:
            adf["cwe"] = df["cwe"].astype(str).values
            top_cwes = adf["cwe"].value_counts().head(6).index.tolist()
            cwe_rows = []
            for cw in top_cwes:
                sub = adf[adf["cwe"] == cw]
                cwe_rows.append(
                    {
                        "cwe": cw,
                        "n": int(len(sub)),
                        "acc": round(float((sub["y"] == sub["pred"]).mean()), 4),
                        "recall_insecure": round(
                            float(((sub["y"] == 1) & (sub["pred"] == 1)).sum() / max(1, (sub["y"] == 1).sum())), 4
                        ),
                        "mean_p": round(float(sub["p"].mean()), 4),
                    }
                )
            out["top_cwe_slices"] = cwe_rows
        return out

    pv = pd.read_parquet(ML_ROOT / "v2_1" / "data" / "independent_primevul_test.parquet")
    dv = pd.read_parquet(ML_ROOT / "data" / "processed" / "group_isolated" / "test.parquet")

    # Hybrid check
    sample_vul = "void copy_user_tag(char *dst, const char *src) {\n    strcpy(dst, src);\n}"
    ml_expl = pipe.explain_single(sample_vul, model_version=meta["model_version"])
    hybrid_rep = build_hybrid_triage_report(
        ml_explanation=ml_expl,
        semgrep_findings=[
            {
                "rule_id": "c.lang.security.insecure-use-strcpy",
                "severity": "WARNING",
                "start_line": 2,
                "message": "Avoid strcpy",
            }
        ],
    )

    return {
        "primevul_independent_test": analyze_df(pv, "independent_primevul_test"),
        "devign_reference_test": analyze_df(dv, "group_isolated_devign_test"),
        "hybrid_triage_smoke": {
            "combined_triage_tier": hybrid_rep["combined_triage_tier"],
            "triage_summary": hybrid_rep["triage_summary"],
            "ml_is_confirmed_vulnerability": hybrid_rep["ml_risk_assessment"]["is_confirmed_vulnerability"],
            "ml_prediction": hybrid_rep["ml_risk_assessment"]["prediction"],
            "ml_insecure_probability": hybrid_rep["ml_risk_assessment"]["insecure_probability"],
            "ml_confidence_level": hybrid_rep["ml_risk_assessment"]["confidence_level"],
            "semgrep_finding_count": hybrid_rep["semgrep_sast_findings"]["finding_count"],
        },
    }


def run_cli_matrix() -> list[dict]:
    py_exe = str(ML_ROOT / ".venv" / "Scripts" / "python.exe")
    predict_py = str(ML_ROOT / "src" / "predict.py")
    long_code = "int long_fn(int n, char *buf) {\n    if (!buf || n <= 0) return -1;\n" + (
        "    for (int i = 0; i < n; i++) { buf[i] = 0; }\n" * 90
    ) + "    return 0;\n}"
    cases = [
        ("v21_short_vuln", ["--artifact-dir", "candidates/v2.1.0"], json.dumps({"code": "void copy_user_tag(char *dst, const char *src) { strcpy(dst, src); }"})),
        ("v21_short_safe", ["--artifact-dir", "candidates/v2.1.0"], json.dumps({"code": "int copy_user_tag_safe(char *dst, size_t cap, const char *src) { if (!dst || !src || cap == 0) return -1; strncpy(dst, src, cap - 1); dst[cap - 1] = '\\0'; return 0; }"})),
        ("v21_long_fn", ["--artifact-dir", "candidates/v2.1.0"], json.dumps({"code": long_code})),
        ("v21_cpp_template", ["--artifact-dir", "candidates/v2.1.0"], json.dumps({"code": "#include <vector>\nint sum_vec(const std::vector<int>& v) { int s = 0; for (auto x : v) s += x; return s; }"})),
        ("v21_syntax_error", ["--artifact-dir", "candidates/v2.1.0"], json.dumps({"code": "int broken_fn(int a { return a + ;"})),
        ("v21_empty_stdin", ["--artifact-dir", "candidates/v2.1.0"], ""),
        ("v21_malformed_json", ["--artifact-dir", "candidates/v2.1.0"], "{bad json"),
        ("v21_whitespace_code", ["--artifact-dir", "candidates/v2.1.0"], json.dumps({"code": "   \n\t  "})),
        ("v120_default_regression", [], json.dumps({"code": "void copy_user_tag(char *dst, const char *src) { strcpy(dst, src); }"})),
    ]
    results = []
    for name, extra_args, stdin_text in cases:
        t0 = time.perf_counter()
        proc = subprocess.run(
            [py_exe, predict_py, *extra_args],
            input=stdin_text,
            text=True,
            capture_output=True,
            timeout=30,
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        parsed = None
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                parsed = json.loads(proc.stdout)
            except json.JSONDecodeError:
                parsed = {"raw_stdout": proc.stdout[:200]}
        results.append(
            {
                "case": name,
                "returncode": proc.returncode,
                "elapsed_ms": elapsed_ms,
                "stderr": proc.stderr.strip()[:200] if proc.stderr else "",
                "output_summary": {
                    k: parsed.get(k)
                    for k in ("prediction", "predicted_class", "secure_probability", "insecure_probability", "model_version", "confidence_level", "parser_status")
                    if isinstance(parsed, dict) and k in parsed
                }
                if isinstance(parsed, dict)
                else parsed,
            }
        )
    return results


def measure_memory_profile() -> dict:
    tracemalloc.start()
    cand_dir = ML_ROOT / "artifacts" / "candidates" / "v2.1.0"
    t0 = time.perf_counter()
    pipe = joblib.load(cand_dir / "code_risk_pipeline.joblib")
    load_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    t1 = time.perf_counter()
    _ = pipe.explain_single("void f(char *d, const char *s) { strcpy(d, s); }", model_version="2.1.0-rc1")
    infer_ms = round((time.perf_counter() - t1) * 1000.0, 2)
    current_b, peak_b = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    rss_mb = None
    try:
        import psutil  # type: ignore
        rss_mb = round(psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024), 2)
    except Exception:
        pass
    return {
        "load_ms": load_ms,
        "first_infer_ms": infer_ms,
        "tracemalloc_current_mb": round(current_b / (1024 * 1024), 2),
        "tracemalloc_peak_mb": round(peak_b / (1024 * 1024), 2),
        "process_rss_mb": rss_mb,
    }


def main() -> None:
    mem_res = measure_memory_profile()
    manifest_res = verify_protection_manifest()
    err_res = run_error_analysis()
    cli_res = run_cli_matrix()
    out = {
        "memory_profile": mem_res,
        "protection_manifest": manifest_res,
        "error_analysis_and_hybrid": err_res,
        "cli_matrix": cli_res,
    }
    out_path = ML_ROOT / "v2_1" / "reports" / "phase9_10_verification.json"
    out_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
