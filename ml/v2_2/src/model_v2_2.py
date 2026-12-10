"""Self-contained ForgeFlow C/C++ Vulnerability Risk Candidate Model (v2.2.0).

Supports:
  - Sink-anchored Tree-sitter AST/CFG/DFG program slicing (scale-free guard-to-sink ratios + slice text)
  - Pair-contrastive pre-fix/post-fix patch delta scoring (trained on verified 1:1 CVEs)
  - Calibrated hybrid probability estimation + grounded code/slice explanations & limitations
"""
from __future__ import annotations

import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
from scipy.sparse import csr_matrix, hstack
from sklearn.linear_model import LogisticRegression

_THIS_DIR = Path(__file__).resolve().parent
_ML_SRC = _THIS_DIR.parents[1] / "src"
for _p in (str(_THIS_DIR), str(_ML_SRC)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from features_v2 import c_syntax_skeleton, split_c_subtokens  # noqa: E402
from program_slicer import SLICE_FEATURE_NAMES, extract_sink_anchored_slice  # noqa: E402


class ForgeFlowSlicePairModelV22:
    """Calibrated Sink-Sliced + Pair-Contrastive C/C++ Vulnerability Risk Estimator (v2.2.0-rc1)."""

    def __init__(self, threshold: float = 0.50, direct_expert: str | None = None):
        self.threshold = float(threshold)
        self.direct_expert = direct_expert
        self.ece_validated: float | None = None

        # Fitted vectorizers & scalers (assigned by training script)
        self.v_slice_txt = None
        self.v_slice_tags = None
        self.v_skel = None
        self.v_sub = None
        self.sc_slice_std = None
        self.sc_pair_std = None

        # Experts: Devign-Slice LR/HGB, Scale-Free Slice NB, Pair-Contrastive Delta Scorer
        self.clf_slice_lr = None
        self.clf_slice_hgb = None
        self.clf_slice_cnb = None
        self.pair_delta_lr = None
        self.meta_lr: LogisticRegression | None = None
        self.expert_names: list[str] = []

    def _featurize_batch(self, codes: list[str]) -> dict[str, Any]:
        norm_codes = [str(c).replace("\r\n", "\n") for c in codes]
        s_feats, s_txts, s_tags, diags = [], [], [], []
        for c in norm_codes:
            res = extract_sink_anchored_slice(c)
            s_feats.append(res["features"])
            s_txts.append(res["slice_text"] or "EMPTY_SLICE")
            s_tags.append(res["slice_tags"] or "NO_SINKS")
            diags.append(res["diag"])

        slice_arr = np.asarray(s_feats, dtype=np.float32)
        skel_list = [c_syntax_skeleton(c) for c in norm_codes]
        sub_list = [split_c_subtokens(c) for c in norm_codes]

        m_stxt = self.v_slice_txt.transform(s_txts)
        m_stag = self.v_slice_tags.transform(s_tags)
        m_skel = self.v_skel.transform(skel_list)
        m_sub = self.v_sub.transform(sub_list)

        slice_std = self.sc_slice_std.transform(slice_arr)
        slice_mm = np.clip(slice_arr / (np.maximum(self.sc_slice_std.scale_, 1.0) * 3.0), 0.0, 1.0)

        X_slice_lr = hstack([m_stxt, m_stag, m_skel, csr_matrix(slice_std * 0.35)]).tocsr()
        X_slice_nb = hstack([m_stxt, m_stag, csr_matrix(slice_mm * 0.5)]).tocsr()
        X_pair = hstack([m_stxt, m_stag, m_sub, csr_matrix(self.sc_pair_std.transform(slice_arr) * 0.40)]).tocsr()

        return {
            "slice_arr": slice_arr,
            "X_slice_lr": X_slice_lr,
            "X_slice_nb": X_slice_nb,
            "X_pair": X_pair,
            "diags": diags,
            "s_txts": s_txts,
            "s_tags": s_tags,
        }

    def component_scores_from_features(self, feat_dict: dict[str, Any]) -> np.ndarray:
        p_sl_lr = self.clf_slice_lr.predict_proba(feat_dict["X_slice_lr"])[:, 1]
        p_sl_hgb = self.clf_slice_hgb.predict_proba(feat_dict["slice_arr"])[:, 1]
        p_sl_nb = self.clf_slice_cnb.predict_proba(feat_dict["X_slice_nb"])[:, 1]
        pair_margin = self.pair_delta_lr.decision_function(feat_dict["X_pair"])
        p_pair = 1.0 / (1.0 + np.exp(-np.clip(pair_margin, -12.0, 12.0)))
        return np.column_stack([p_sl_lr, p_sl_hgb, p_sl_nb, p_pair])

    def _predict_from_features(self, feat: dict[str, Any]) -> tuple[np.ndarray, np.ndarray]:
        comp = self.component_scores_from_features(feat)
        expert = getattr(self, "direct_expert", None)
        if expert == "slice_lr":
            p1 = comp[:, 0]
            return np.column_stack([1.0 - p1, p1]), comp
        if expert == "slice_hgb":
            p1 = comp[:, 1]
            return np.column_stack([1.0 - p1, p1]), comp
        if expert == "slice_nb":
            p1 = comp[:, 2]
            return np.column_stack([1.0 - p1, p1]), comp
        if expert == "pair_delta":
            p1 = comp[:, 3]
            return np.column_stack([1.0 - p1, p1]), comp
        return self.meta_lr.predict_proba(comp), comp

    def predict_proba(self, X) -> np.ndarray:
        feat = self._featurize_batch(list(X))
        probs, _ = self._predict_from_features(feat)
        return probs

    def predict(self, X) -> np.ndarray:
        probs = self.predict_proba(X)[:, 1]
        return (probs >= self.threshold).astype(int)

    def raw_pair_scores(self, X) -> np.ndarray:
        feat = self._featurize_batch(list(X))
        return self.pair_delta_lr.decision_function(feat["X_pair"])

    def explain_single(self, code: str, model_version: str = "2.2.0-rc1") -> dict[str, Any]:
        t0 = time.perf_counter()
        feat = self._featurize_batch([str(code)])
        prob_mat, comp = self._predict_from_features(feat)
        probs = prob_mat[0]
        sec_p = float(probs[0])
        ins_p = float(probs[1])
        pred_cls = 1 if ins_p >= self.threshold else 0
        margin = abs(ins_p - self.threshold)
        conf = "high" if margin >= 0.15 else ("moderate" if margin >= 0.06 else "low")
        d = feat["diags"][0]

        evidence = []
        if d["parse_has_error"]:
            evidence.append(f"Tree-sitter parser flagged {d['error_nodes']} error node(s) (partial macro/header context).")
        if d["copy_unguarded"] > 0:
            evidence.append(f"{d['copy_unguarded']} string/memory copy sink(s) without an intra-procedural bounds/null guard.")
        if d["copy_guarded"] > 0:
            evidence.append(f"{d['copy_guarded']} copy sink(s) protected by dominating length/destination checks.")
        if d["deref_before_null"] > 0:
            evidence.append(f"{d['deref_before_null']} pointer variable(s) dereferenced before a later NULL check.")
        if d["array_unguarded"] > 0:
            evidence.append(f"{d['array_unguarded']} array access(es) missing dominating bounds checks on index variables.")
        if d["alloc_arith_risk"] > 0:
            evidence.append(f"{d['alloc_arith_risk']} allocation size expression(s) use unchecked integer arithmetic.")
        if d["uaf_events"] > 0 or d["double_free_events"] > 0:
            evidence.append(f"Potential heap lifetime risk: {d['uaf_events']} UAF / {d['double_free_events']} double-free indicator(s).")
        if d["safe_null_free"] > 0:
            evidence.append(f"{d['safe_null_free']} safe nullifying deallocation call(s) (e.g. av_freep) recognized.")
        if d["non_aborting_checks"] > 0:
            evidence.append(f"{d['non_aborting_checks']} conditional check(s) log/branch without aborting execution before fallthrough.")
        if not evidence:
            evidence.append(f"Sliced {d['slice_stmts']}/{d['total_stmts']} statements; no dominant static risk indicators flagged.")

        return {
            "prediction": "potentially_insecure" if pred_cls == 1 else "secure",
            "predicted_class": pred_cls,
            "secure_probability": round(sec_p, 4),
            "insecure_probability": round(ins_p, 4),
            "model_version": model_version,
            "confidence_level": conf,
            "probability_calibrated": False,
            "parser_status": {
                "language": d["language"],
                "parse_has_error": d["parse_has_error"],
                "error_nodes": d["error_nodes"],
            },
            "slice_summary": {
                "total_statements": d["total_stmts"],
                "sliced_statements": d["slice_stmts"],
                "component_scores": {
                    "slice_lexical_p": round(float(comp[0, 0]), 4),
                    "slice_relational_hgb_p": round(float(comp[0, 1]), 4),
                    "slice_nb_p": round(float(comp[0, 2]), 4),
                    "pair_contrastive_p": round(float(comp[0, 3]), 4),
                },
            },
            "structural_and_dataflow_evidence": evidence,
            "limitations": [
                "Statistical function-level ML estimate only — NOT a confirmed vulnerability.",
                "Intra-procedural slicing cannot observe caller contracts, external struct state, or unexpanded project macros.",
            ],
            "inference_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }
