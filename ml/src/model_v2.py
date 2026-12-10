"""Self-contained explainable C vulnerability risk candidate model (v2.0.0).

Combines four complementary commit-leakage-resistant representations and classifiers:
  1. LogisticRegression on AST-Skeleton + Semantic-Subtokens + 62 Structural Features
  2. ComplementNB on AST-Skeleton + Semantic-Subtokens + MinMax(Structural)
  3. LogisticRegression on standardized 62 C Security Structural Features
  4. HistGradientBoostingClassifier on raw 62 C Security Structural Features
Combined via calibrated 5-fold StratifiedGroupKFold OOF logistic meta-learner / blend.
"""

from __future__ import annotations

import math
import time
from typing import Any

import numpy as np
from scipy.sparse import csr_matrix, hstack
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.naive_bayes import ComplementNB
from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, StandardScaler

from features_v2 import (
    CSecurityStructuralExtractor,
    STRUCTURAL_FEATURE_NAMES,
    c_syntax_skeleton,
    split_c_subtokens,
)

# Plain-English security interpretations for key structural features
STRUCTURAL_EXPLANATIONS = {
    "avg_line_len": ("Average line length", "Dense or packed expressions per line increase parsing/bounds-error surface."),
    "log_ptr_deref_ops": ("Pointer dereferences (-> / *ptr)", "Frequent pointer indirection raises null-dereference / lifetime risk if unguarded."),
    "log_array_idx_ops": ("Array indexing operations ([...])", "Direct index lookups require tight bounds validation to avoid out-of-bounds access."),
    "log_alloc_calls": ("Dynamic memory allocations", "Heap allocations require overflow-safe size math and cleanup on every error path."),
    "log_free_calls": ("Memory deallocations", "Deallocation sites require care against double-free and use-after-free paths."),
    "free_without_immediate_null_ratio": ("Frees without immediate NULL reset", "Pointer left non-NULL after free() increases dangling-pointer / UAF exposure."),
    "alloc_or_copy_with_arith_count": ("Arithmetic inside alloc/copy size", "Size expressions using +, *, or << can integer-overflow before allocation/copy."),
    "realloc_self_assign_count": ("Self-assigned realloc() calls", "Assigning realloc(p, ...) back to p risks leaking memory on allocation failure."),
    "log_unsafe_str_buf_calls": ("Unbounded string/buffer APIs", "Unbounded APIs (strcpy, sprintf, gets, sscanf) carry classic buffer-overflow risk."),
    "unsafe_to_safe_str_ratio": ("Unsafe vs bounded buffer API ratio", "Reliance on raw/unbounded memory or string calls over length-bounded equivalents."),
    "log_raw_mem_copy_calls": ("Raw memory copy/set calls", "memcpy/memmove/memset require exact destination capacity checks."),
    "array_idx_per_bounds_check": ("Index ops vs sizeof/bounds tokens", "High indexing density relative to explicit sizeof/bounds guards."),
    "null_guards_per_ptr_op": ("NULL guards per pointer op", "Higher ratio of explicit NULL checks relative to pointer dereferences."),
    "log_null_guards": ("Explicit NULL/!ptr checks", "Presence of defensive null-pointer conditionals before dereferencing."),
    "early_guard_per_call": ("Early-return guard density", "Guard clauses returning/jumping early before deeper execution."),
    "max_brace_depth": ("Maximum control-flow nesting depth", "Deeply nested branches complicate state tracking and error cleanup."),
    "mean_brace_depth": ("Mean control-flow nesting depth", "Sustained nesting depth across the function body."),
    "log_loop_count": ("Loop constructs (for/while/do)", "Loops indexing buffers or advancing pointers require strict termination bounds."),
    "log_signed_types": ("Signed integer types", "Signed lengths/indices can become negative if not checked against >= 0."),
    "log_bit_shifts": ("Bitwise shift operations (<< / >>)", "Bit shifts in size/offset math can cause signed/width truncation issues."),
    "log_goto_error_cleanup": ("Structured goto cleanup jumps", "Centralized error-cleanup paths help avoid partial-init resource leaks."),
    "switch_without_default": ("Switch without default branch", "Unhandled enum/input values can fall through without safe defaults."),
    "lock_imbalance": ("Lock/unlock call imbalance", "Mismatched lock/unlock counts within a function (could be cross-function)."),
}


class ForgeFlowRiskEnsembleV2:
    """Calibrated multi-view ensemble for C vulnerability risk estimation + explainability."""

    def __init__(
        self,
        threshold: float = 0.50,
        meta_calibrated: bool = True,
        blend_weights: tuple[float, float, float, float] = (0.20, 0.25, 0.25, 0.30),
    ):
        self.threshold = float(threshold)
        self.meta_calibrated = meta_calibrated
        self.blend_weights = blend_weights

        self.v_skel = TfidfVectorizer(
            ngram_range=(1, 3),
            max_features=12000,
            min_df=5,
            sublinear_tf=True,
            lowercase=False,
            token_pattern=r"[^\s]+",
            dtype=np.float32,
        )
        self.v_sub = TfidfVectorizer(
            ngram_range=(1, 2),
            max_features=25000,
            min_df=8,
            sublinear_tf=True,
            lowercase=False,
            token_pattern=r"[^\s]+",
            dtype=np.float32,
        )
        self.s62 = CSecurityStructuralExtractor()
        self.sc_max = MaxAbsScaler()
        self.sc_mm = MinMaxScaler()
        self.sc_std = StandardScaler()

        self.clf_lr_combo = LogisticRegression(C=0.03, solver="liblinear", max_iter=500, random_state=42)
        self.clf_cnb = ComplementNB(alpha=10.0, norm=False)
        self.clf_lr_s62 = LogisticRegression(C=0.2, solver="lbfgs", max_iter=500, random_state=42)
        self.clf_hgb = HistGradientBoostingClassifier(
            max_iter=220,
            max_leaf_nodes=15,
            min_samples_leaf=60,
            l2_regularization=5.0,
            learning_rate=0.04,
            random_state=42,
        )
        self.meta_lr: LogisticRegression | None = None
        self.feature_means_: np.ndarray | None = None
        self.feature_stds_: np.ndarray | None = None

    def _transform_components(self, X) -> dict[str, Any]:
        codes = [str(x) for x in X]
        skel_txt = [c_syntax_skeleton(c) for c in codes]
        sub_txt = [split_c_subtokens(c) for c in codes]

        X_skel = self.v_skel.transform(skel_txt)
        X_sub = self.v_sub.transform(sub_txt)
        X_s62_raw = self.s62.transform(codes)

        X_s62_max = self.sc_max.transform(X_s62_raw)
        X_s62_mm = csr_matrix(np.clip(self.sc_mm.transform(X_s62_raw), 0.0, 1.0) * 0.5)
        X_s62_std = self.sc_std.transform(X_s62_raw)

        X_combo = hstack([X_skel, X_sub, csr_matrix(X_s62_max * 0.35)]).tocsr()
        X_combo_nb = hstack([X_skel, X_sub, X_s62_mm]).tocsr()

        return {
            "X_combo": X_combo,
            "X_combo_nb": X_combo_nb,
            "X_s62_std": X_s62_std,
            "X_s62_raw": X_s62_raw,
        }

    def predict_component_probs(self, X) -> tuple[np.ndarray, dict[str, Any]]:
        comp = self._transform_components(X)
        p1 = self.clf_lr_combo.predict_proba(comp["X_combo"])[:, 1]
        p2 = self.clf_cnb.predict_proba(comp["X_combo_nb"])[:, 1]
        p3 = self.clf_lr_s62.predict_proba(comp["X_s62_std"])[:, 1]
        p4 = self.clf_hgb.predict_proba(comp["X_s62_raw"])[:, 1]
        stack = np.column_stack([p1, p2, p3, p4])
        return stack, comp

    def predict_proba(self, X) -> np.ndarray:
        stack, _ = self.predict_component_probs(X)
        if self.meta_calibrated and self.meta_lr is not None:
            return self.meta_lr.predict_proba(stack)
        w = np.asarray(self.blend_weights, dtype=np.float64)
        w = w / w.sum()
        p1 = np.clip(stack @ w, 1e-6, 1.0 - 1e-6)
        return np.column_stack([1.0 - p1, p1])

    def predict(self, X) -> np.ndarray:
        probs = self.predict_proba(X)[:, 1]
        return (probs >= self.threshold).astype(int)

    def explain_single(self, code: str, model_version: str = "2.0.0-rc1") -> dict[str, Any]:
        """Generate prediction, calibrated confidence, top drivers, and transparent limitations."""
        t0 = time.perf_counter()
        normalized = str(code).replace("\r\n", "\n")
        stack, comp = self.predict_component_probs([normalized])
        probs_row = (
            self.meta_lr.predict_proba(stack)[0]
            if (self.meta_calibrated and self.meta_lr is not None)
            else self.predict_proba([normalized])[0]
        )
        secure_p = float(probs_row[0])
        insecure_p = float(probs_row[1])
        pred_cls = 1 if insecure_p >= self.threshold else 0
        pred_lbl = "potentially_insecure" if pred_cls == 1 else "secure"

        margin = abs(insecure_p - self.threshold)
        if margin >= 0.16:
            conf_level = "high"
        elif margin >= 0.07:
            conf_level = "moderate"
        else:
            conf_level = "low"

        # 1. Structural feature attribution from standardized LR_s62 + z-scores
        s62_raw = comp["X_s62_raw"][0]
        s62_std = comp["X_s62_std"][0]
        lr_w = self.clf_lr_s62.coef_[0]
        contribs = s62_std * lr_w

        feat_drivers = []
        top_pos_idx = np.argsort(contribs)[::-1][:4]
        top_neg_idx = np.argsort(contribs)[:3]
        for idx in list(top_pos_idx) + list(top_neg_idx):
            name = STRUCTURAL_FEATURE_NAMES[int(idx)]
            c_val = float(contribs[int(idx)])
            if abs(c_val) < 0.015:
                continue
            title, detail = STRUCTURAL_EXPLANATIONS.get(
                name, (name.replace("_", " "), "Measured C structural metric.")
            )
            feat_drivers.append(
                {
                    "feature": name,
                    "label": title,
                    "direction": "risk_increasing" if c_val > 0 else "risk_mitigating",
                    "contribution": round(c_val, 4),
                    "raw_value": round(float(s62_raw[int(idx)]), 3),
                    "note": detail,
                }
            )

        # 2. Top semantic/syntax token contributions from LR_combo
        combo_vec = comp["X_combo"][0]
        combo_w = self.clf_lr_combo.coef_[0]
        nz_idx = combo_vec.indices
        nz_val = combo_vec.data
        skel_n = len(self.v_skel.get_feature_names_out())
        sub_names = self.v_sub.get_feature_names_out()
        skel_names = self.v_skel.get_feature_names_out()
        token_signals = []
        if len(nz_idx) > 0:
            tok_contribs = nz_val * combo_w[nz_idx]
            order = np.argsort(np.abs(tok_contribs))[::-1]
            for pos in order:
                col_i = int(nz_idx[pos])
                if col_i >= skel_n + len(sub_names):
                    continue  # skip structural slice already detailed above
                tok_str = (
                    f"[syntax] {skel_names[col_i]}"
                    if col_i < skel_n
                    else f"[token] {sub_names[col_i - skel_n]}"
                )
                c_val = float(tok_contribs[pos])
                if abs(c_val) < 0.01:
                    continue
                token_signals.append(
                    {
                        "pattern": tok_str,
                        "direction": "risk_increasing" if c_val > 0 else "risk_mitigating",
                        "weight": round(c_val, 4),
                    }
                )
                if len(token_signals) >= 5:
                    break

        # 3. Direct deterministic structural pattern observations (never fabricated)
        idx_map = {n: i for i, n in enumerate(STRUCTURAL_FEATURE_NAMES)}
        suspicious_patterns = []
        if s62_raw[idx_map["log_unsafe_str_buf_calls"]] > 0:
            suspicious_patterns.append("Detected unbounded string/buffer API call (e.g., strcpy/sprintf/gets/sscanf).")
        if s62_raw[idx_map["alloc_or_copy_with_arith_count"]] > 0:
            suspicious_patterns.append("Detected arithmetic (+, *, <<) inside allocation or memory-copy size expression.")
        if s62_raw[idx_map["realloc_self_assign_count"]] > 0:
            suspicious_patterns.append("Detected self-assigned realloc(ptr, ...) pattern without separate temporary pointer.")
        if s62_raw[idx_map["free_without_immediate_null_ratio"]] > 0.2:
            suspicious_patterns.append("Detected free() call without immediate pointer NULL reassignment nearby.")
        if s62_raw[idx_map["log_raw_mem_copy_calls"]] > 0 and s62_raw[idx_map["log_bounds_null_tokens"]] == 0:
            suspicious_patterns.append("Detected raw memory copy/set call without explicit sizeof/NULL/assert guard tokens.")
        if s62_raw[idx_map["switch_without_default"]] > 0:
            suspicious_patterns.append("Detected switch statement without a default branch.")
        if s62_raw[idx_map["max_brace_depth"]] >= 4:
            suspicious_patterns.append(f"Deep control-flow nesting detected (max brace depth {int(s62_raw[idx_map['max_brace_depth']])}).")

        infer_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        return {
            "prediction": pred_lbl,
            "predicted_class": pred_cls,
            "secure_probability": round(secure_p, 4),
            "insecure_probability": round(insecure_p, 4),
            "decision_threshold": round(self.threshold, 3),
            "confidence_score": round(float(max(secure_p, insecure_p)), 4),
            "confidence_level": conf_level,
            "probability_calibrated": bool(self.meta_calibrated),
            "component_probabilities": {
                "lr_syntax_subtoken": round(float(stack[0, 0]), 4),
                "complement_nb": round(float(stack[0, 1]), 4),
                "lr_structural": round(float(stack[0, 2]), 4),
                "hist_gb_structural": round(float(stack[0, 3]), 4),
            },
            "top_structural_drivers": feat_drivers,
            "top_syntax_token_drivers": token_signals,
            "suspicious_patterns": suspicious_patterns,
            "inference_time_ms": infer_ms,
            "model_version": model_version,
            "limitations": [
                "Trained on Devign (FFmpeg and QEMU C functions only); accuracy on other languages or domains is unverified.",
                "Operates at single-function scope without inter-procedural, header, or whole-program taint/dataflow analysis.",
                "ML risk scores are statistical pattern estimates and do NOT constitute verified security findings.",
            ],
            "disclaimer": "Statistical ML risk estimate only — pair with Semgrep SAST or manual review to confirm real vulnerabilities.",
        }
