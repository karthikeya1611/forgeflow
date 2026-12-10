"""Self-contained ForgeFlow C/C++ Vulnerability Risk Candidate Model (v2.1.0-rc1).

Combines:
  - Phase 2: Real Tree-sitter C/C++ AST structural counts + parse-error reporting
  - Phase 3: Intra-procedural CFG check-before-use dominance (aborting vs non-aborting guards)
  - Phase 4: Intra-procedural def-use tracking (pointer aliases, alloc arithmetic, copy bounds,
             UAF/double-free state machine, safe av_freep(&p) semantics)
  - Phase 5: AST-CFG path tokens + syntax skeletons + semantic subtokens + boundary (< vs <=) cues
  - Legacy parse-resilient RegexStruct62 features for macro/preprocessor resilience
"""

from __future__ import annotations

import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
from scipy.sparse import csr_matrix, hstack
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.naive_bayes import ComplementNB
from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, StandardScaler

# Ensure both ml/src and ml/v2_1/src are importable upon joblib.load
_THIS_DIR = Path(__file__).resolve().parent
_ML_SRC = _THIS_DIR.parents[1] / "src"
for _p in (str(_THIS_DIR), str(_ML_SRC)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from ast_cfg_dfg import AST_CFG_DFG_FEATURE_NAMES, analyze_function_ast_cfg_dfg  # noqa: E402
from features_v2 import CSecurityStructuralExtractor, STRUCTURAL_FEATURE_NAMES, c_syntax_skeleton, split_c_subtokens  # noqa: E402


class ForgeFlowRiskEnsembleV21:
    """Calibrated AST+CFG+DFG+Lexical C/C++ Vulnerability Risk Model (v2.1.0-rc1)."""

    def __init__(self, threshold: float = 0.45):
        self.threshold = float(threshold)
        self.ece_validated: float | None = None

        self.v_atok = TfidfVectorizer(
            ngram_range=(1, 3), max_features=6000, min_df=5,
            sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32,
        )
        self.v_skel = TfidfVectorizer(
            ngram_range=(1, 3), max_features=12000, min_df=5,
            sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32,
        )
        self.v_sub = TfidfVectorizer(
            ngram_range=(1, 2), max_features=25000, min_df=8,
            sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32,
        )
        self.s62 = CSecurityStructuralExtractor()
        self.sc_s62_std = StandardScaler()
        self.sc_ast_std = StandardScaler()
        self.sc_comb_max = MaxAbsScaler()
        self.sc_comb_mm = MinMaxScaler()

        self.clf_hyb_lr = LogisticRegression(C=0.03, solver="liblinear", max_iter=500, random_state=42)
        self.clf_hyb_cnb = ComplementNB(alpha=10.0, norm=False)
        self.clf_s62_lr = LogisticRegression(C=0.2, solver="liblinear", max_iter=500, random_state=42)
        self.clf_s62_hgb = HistGradientBoostingClassifier(
            max_iter=180, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.05, random_state=42,
        )
        self.clf_ast_hgb = HistGradientBoostingClassifier(
            max_iter=180, max_leaf_nodes=15, min_samples_leaf=60, l2_regularization=5.0, learning_rate=0.05, random_state=42,
        )
        self.meta_lr: LogisticRegression | None = None

    def _extract_batch(self, X) -> dict[str, Any]:
        codes = [str(x).replace("\r\n", "\n") for x in X]
        ast_rows, diags, atok_txts = [], [], []
        for c in codes:
            vec, diag, atok = analyze_function_ast_cfg_dfg(c)
            ast_rows.append(vec)
            diags.append(diag)
            atok_txts.append(" ".join(atok))
        ast_arr = np.asarray(ast_rows, dtype=np.float32)
        s62_arr = self.s62.transform(codes)
        comb_dense = np.hstack([s62_arr, ast_arr])

        skel_txt = [c_syntax_skeleton(c) for c in codes]
        sub_txt = [split_c_subtokens(c) for c in codes]

        m_at = self.v_atok.transform(atok_txts)
        m_sk = self.v_skel.transform(skel_txt)
        m_sb = self.v_sub.transform(sub_txt)

        X_hyb_lr = hstack([m_at, m_sk, m_sb, csr_matrix(self.sc_comb_max.transform(comb_dense) * 0.35)]).tocsr()
        X_hyb_nb = hstack([m_at, m_sk, m_sb, csr_matrix(np.clip(self.sc_comb_mm.transform(comb_dense), 0, 1) * 0.5)]).tocsr()

        return {
            "X_hyb_lr": X_hyb_lr,
            "X_hyb_nb": X_hyb_nb,
            "X_s62_raw": s62_arr,
            "X_s62_std": self.sc_s62_std.transform(s62_arr),
            "X_ast_raw": ast_arr,
            "X_ast_std": self.sc_ast_std.transform(ast_arr),
            "diags": diags,
            "m_at": m_at,
            "m_sk": m_sk,
            "m_sb": m_sb,
        }

    def predict_component_probs_from_arrays(self, X_hyb_lr, X_hyb_nb, X_s62_std, X_s62_raw, X_ast_raw) -> np.ndarray:
        p1 = self.clf_hyb_lr.predict_proba(X_hyb_lr)[:, 1]
        p2 = self.clf_hyb_cnb.predict_proba(X_hyb_nb)[:, 1]
        p3 = self.clf_s62_lr.predict_proba(X_s62_std)[:, 1]
        p4 = self.clf_s62_hgb.predict_proba(X_s62_raw)[:, 1]
        p5 = self.clf_ast_hgb.predict_proba(X_ast_raw)[:, 1]
        return np.column_stack([p1, p2, p3, p4, p5])

    def predict_proba(self, X) -> np.ndarray:
        comp = self._extract_batch(X)
        stack = self.predict_component_probs_from_arrays(
            comp["X_hyb_lr"], comp["X_hyb_nb"], comp["X_s62_std"], comp["X_s62_raw"], comp["X_ast_raw"]
        )
        return self.meta_lr.predict_proba(stack)

    def predict(self, X) -> np.ndarray:
        probs = self.predict_proba(X)[:, 1]
        return (probs >= self.threshold).astype(int)

    def explain_single(self, code: str, model_version: str = "2.1.0-rc1") -> dict[str, Any]:
        """Return calibrated prediction + Tree-sitter AST/CFG/DFG structural evidence & limitations."""
        t0 = time.perf_counter()
        normalized = str(code).replace("\r\n", "\n")
        comp = self._extract_batch([normalized])
        stack = self.predict_component_probs_from_arrays(
            comp["X_hyb_lr"], comp["X_hyb_nb"], comp["X_s62_std"], comp["X_s62_raw"], comp["X_ast_raw"]
        )
        probs = self.meta_lr.predict_proba(stack)[0]
        secure_p = float(probs[0])
        insecure_p = float(probs[1])
        pred_cls = 1 if insecure_p >= self.threshold else 0
        pred_lbl = "potentially_insecure" if pred_cls == 1 else "secure"

        margin = abs(insecure_p - self.threshold)
        conf_level = "high" if margin >= 0.15 else ("moderate" if margin >= 0.06 else "low")

        diag = comp["diags"][0]
        ast_vec = comp["X_ast_raw"][0]
        ast_map = {n: float(ast_vec[i]) for i, n in enumerate(AST_CFG_DFG_FEATURE_NAMES)}

        # Code-grounded structural & CFG/DFG observations (never fabricated)
        evidence = []
        if diag["non_aborting_checks"] > 0:
            evidence.append(
                f"CFG detected {diag['non_aborting_checks']} conditional check(s) that fall through without returning/aborting."
            )
        if diag["deref_before_null_check"] > 0:
            evidence.append(
                f"CFG detected {diag['deref_before_null_check']} pointer dereference(s) occurring before a later NULL check."
            )
        if diag["bounds_check_after_array"] > 0:
            evidence.append(
                f"CFG detected {diag['bounds_check_after_array']} array access(es) preceding a later bounds check."
            )
        if diag["unguarded_array_access"] > 0:
            evidence.append(
                f"CFG tracked {diag['unguarded_array_access']} array index access(es) without a dominating bounds guard (vs {diag['guarded_array_access']} guarded)."
            )
        if diag["unguarded_copy_sink"] > 0:
            evidence.append(
                f"Data-flow tracked {diag['unguarded_copy_sink']} memory-copy sink(s) whose length expression lacks a local bounds guard."
            )
        if diag["use_after_free_risk"] > 0 or diag["double_free_risk"] > 0:
            evidence.append(
                f"Data-flow detected potential lifetime issue (UAF signals={diag['use_after_free_risk']}, double-free signals={diag['double_free_risk']})."
            )
        if diag["safe_nullifying_free_count"] > 0:
            evidence.append(
                f"Recognized {diag['safe_nullifying_free_count']} safe nullifying deallocation call(s) (e.g., av_freep(&ptr))."
            )
        if ast_map["log_alloc_arith_overflow_risk"] > 0:
            evidence.append("Detected arithmetic (+, *, <<) inside allocation size expression.")
        if ast_map["log_realloc_self_overwrite_risk"] > 0:
            evidence.append("Detected self-assigned realloc(ptr, ...) pattern.")

        # Top token drivers from lexical+AST-path LR
        hyb_vec = comp["X_hyb_lr"][0]
        hyb_w = self.clf_hyb_lr.coef_[0]
        n_at = len(self.v_atok.get_feature_names_out())
        n_sk = len(self.v_skel.get_feature_names_out())
        n_sb = len(self.v_sub.get_feature_names_out())
        at_names = self.v_atok.get_feature_names_out()
        sk_names = self.v_skel.get_feature_names_out()
        sb_names = self.v_sub.get_feature_names_out()
        tok_drivers = []
        if len(hyb_vec.indices) > 0:
            contribs = hyb_vec.data * hyb_w[hyb_vec.indices]
            for pos in np.argsort(np.abs(contribs))[::-1]:
                ci = int(hyb_vec.indices[pos])
                if ci >= n_at + n_sk + n_sb:
                    continue
                if ci < n_at:
                    lbl = f"[ast-cfg] {at_names[ci]}"
                elif ci < n_at + n_sk:
                    lbl = f"[syntax] {sk_names[ci - n_at]}"
                else:
                    lbl = f"[subtoken] {sb_names[ci - n_at - n_sk]}"
                w = float(contribs[pos])
                if abs(w) < 0.008:
                    continue
                tok_drivers.append({
                    "pattern": lbl,
                    "direction": "risk_increasing" if w > 0 else "risk_mitigating",
                    "weight": round(w, 4),
                })
                if len(tok_drivers) >= 5:
                    break

        limitations = [
            "Single-function scope only: cannot verify inter-procedural contracts, header macro definitions, or struct field invariants across files.",
            "Statistical ML risk estimate only — pair with Semgrep SAST or manual audit before treating a prediction as a confirmed vulnerability.",
        ]
        if diag["parse_has_error"]:
            limitations.insert(
                0,
                f"Incomplete Tree-sitter AST parse ({diag['error_nodes']} syntax/macro error node(s) detected); CFG/data-flow coverage may be partial on this snippet.",
            )

        return {
            "prediction": pred_lbl,
            "predicted_class": pred_cls,
            "secure_probability": round(secure_p, 4),
            "insecure_probability": round(insecure_p, 4),
            "decision_threshold": round(self.threshold, 3),
            "confidence_score": round(float(max(secure_p, insecure_p)), 4),
            "confidence_level": conf_level,
            "probability_calibrated": True,
            "parser_status": {
                "language": "C++" if diag["used_cpp"] else "C",
                "parse_has_error": bool(diag["parse_has_error"]),
                "error_nodes": int(diag["error_nodes"]),
            },
            "component_probabilities": {
                "hybrid_ast_lexical_lr": round(float(stack[0, 0]), 4),
                "hybrid_complement_nb": round(float(stack[0, 1]), 4),
                "regex_struct62_lr": round(float(stack[0, 2]), 4),
                "regex_struct62_histgb": round(float(stack[0, 3]), 4),
                "treesitter_ast_cfg_dfg_histgb": round(float(stack[0, 4]), 4),
            },
            "cfg_dfg_summary": diag,
            "structural_and_dataflow_evidence": evidence,
            "top_pattern_drivers": tok_drivers,
            "inference_time_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            "model_version": model_version,
            "limitations": limitations,
            "disclaimer": "Statistical ML risk estimate only — NOT a confirmed vulnerability. Combine with Semgrep rules for deterministic SAST findings.",
        }
