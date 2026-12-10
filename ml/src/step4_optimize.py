"""Step 3 completion (MLP) + Step 4 Hyperparameter Optimization on top 4 diverse candidates.

Uses 5-fold StratifiedGroupKFold (grouped by commit_id) on group_isolated/train
and holdout validation on group_isolated/validation. Never touches test.parquet.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    log_loss,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.naive_bayes import ComplementNB
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, StandardScaler

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from features_v2 import (
    CSecurityStructuralExtractor,
    c_syntax_skeleton,
    split_c_subtokens,
)

ML_ROOT = SRC_DIR.parent
GROUP_DIR = ML_ROOT / "data" / "processed" / "group_isolated"
REPORTS_DIR = ML_ROOT / "reports"
CACHE_PATH = Path(r"C:\Users\laksh\.gemini\antigravity\brain\b8f68746-7fd5-408b-a7ea-6cd80d4cc98a\scratch\step34_feature_cache.joblib")


def calc_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        mask = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        if mask.any():
            ece += (mask.sum() / n) * abs(float(y_true[mask].mean()) - float(y_prob[mask].mean()))
    return round(float(ece), 4)


def calc_metrics(y_true: np.ndarray, y_prob: np.ndarray, thr: float = 0.5) -> dict:
    p = np.clip(y_prob, 1e-6, 1.0 - 1e-6)
    y_pred = (p >= thr).astype(int)
    return {
        "threshold": round(float(thr), 3),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, p)), 4),
        "pr_auc": round(float(average_precision_score(y_true, p)), 4),
        "brier": round(float(brier_score_loss(y_true, p)), 4),
        "log_loss": round(float(log_loss(y_true, p)), 4),
        "ece": calc_ece(y_true, p),
    }


def make_balanced_cluster_weights(y: np.ndarray, commit_ids: np.ndarray, alpha: float) -> np.ndarray:
    counts = pd.Series(commit_ids).map(pd.Series(commit_ids).value_counts()).to_numpy()
    raw_w = 1.0 / np.power(counts, alpha) if alpha > 0 else np.ones(len(y), dtype=np.float64)
    w = np.empty_like(raw_w, dtype=np.float64)
    for cls in (0, 1):
        mask = y == cls
        w[mask] = raw_w[mask] * (len(y) / 2.0) / raw_w[mask].sum()
    return w


def eval_cv_val(builder_fn, X_tr, y_tr, g_tr, X_va, y_va, sw=None):
    sgkf = StratifiedGroupKFold(n_splits=5)
    oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(X_tr, y_tr, g_tr):
        clf = builder_fn()
        if sw is not None:
            clf.fit(X_tr[ti], y_tr[ti], sample_weight=sw[ti])
        else:
            clf.fit(X_tr[ti], y_tr[ti])
        oof[vi] = clf.predict_proba(X_tr[vi])[:, 1]
    full_clf = builder_fn()
    t0 = time.perf_counter()
    if sw is not None:
        full_clf.fit(X_tr, y_tr, sample_weight=sw)
    else:
        full_clf.fit(X_tr, y_tr)
    fit_sec = time.perf_counter() - t0
    va_prob = full_clf.predict_proba(X_va)[:, 1]
    return oof, va_prob, fit_sec


def load_or_build_features():
    if CACHE_PATH.is_file():
        print("Loading cached Step 3/4 features...", flush=True)
        return joblib.load(CACHE_PATH)

    print("Extracting features once for Step 4 tuning...", flush=True)
    tr = pd.read_parquet(GROUP_DIR / "train.parquet")
    va = pd.read_parquet(GROUP_DIR / "validation.parquet")
    x_tr_raw = tr["func"].astype(str).tolist()
    y_tr = tr["target"].to_numpy(dtype=int)
    g_tr = tr["commit_id"].astype(str).to_numpy()
    x_va_raw = va["func"].astype(str).tolist()
    y_va = va["target"].to_numpy(dtype=int)

    x_tr_skel = [c_syntax_skeleton(s) for s in x_tr_raw]
    x_va_skel = [c_syntax_skeleton(s) for s in x_va_raw]
    x_tr_sub = [split_c_subtokens(s) for s in x_tr_raw]
    x_va_sub = [split_c_subtokens(s) for s in x_va_raw]

    v_skel = TfidfVectorizer(ngram_range=(1, 3), max_features=12000, min_df=5, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    Xtr_skel = v_skel.fit_transform(x_tr_skel)
    Xva_skel = v_skel.transform(x_va_skel)

    v_sub = TfidfVectorizer(ngram_range=(1, 2), max_features=25000, min_df=8, sublinear_tf=True, lowercase=False, token_pattern=r"[^\s]+", dtype=np.float32)
    Xtr_sub = v_sub.fit_transform(x_tr_sub)
    Xva_sub = v_sub.transform(x_va_sub)

    s62 = CSecurityStructuralExtractor()
    Xtr_s62_raw = s62.fit_transform(x_tr_raw)
    Xva_s62_raw = s62.transform(x_va_raw)

    sc_max = MaxAbsScaler()
    Xtr_s62_max = sc_max.fit_transform(Xtr_s62_raw)
    Xva_s62_max = sc_max.transform(Xva_s62_raw)

    sc_mm = MinMaxScaler()
    Xtr_s62_mm = csr_matrix(np.clip(sc_mm.fit_transform(Xtr_s62_raw), 0.0, 1.0) * 0.5)
    Xva_s62_mm = csr_matrix(np.clip(sc_mm.transform(Xva_s62_raw), 0.0, 1.0) * 0.5)

    sc_std = StandardScaler()
    Xtr_s62_std = sc_std.fit_transform(Xtr_s62_raw)
    Xva_s62_std = sc_std.transform(Xva_s62_raw)

    cache = {
        "y_tr": y_tr, "g_tr": g_tr, "y_va": y_va,
        "Xtr_skel": Xtr_skel, "Xva_skel": Xva_skel,
        "Xtr_sub": Xtr_sub, "Xva_sub": Xva_sub,
        "Xtr_s62_raw": Xtr_s62_raw, "Xva_s62_raw": Xva_s62_raw,
        "Xtr_s62_max": Xtr_s62_max, "Xva_s62_max": Xva_s62_max,
        "Xtr_s62_std": Xtr_s62_std, "Xva_s62_std": Xva_s62_std,
        "Xtr_s62_mm": Xtr_s62_mm, "Xva_s62_mm": Xva_s62_mm,
        "Xtr_combo": hstack([Xtr_skel, Xtr_sub, csr_matrix(Xtr_s62_max * 0.35)]).tocsr(),
        "Xva_combo": hstack([Xva_skel, Xva_sub, csr_matrix(Xva_s62_max * 0.35)]).tocsr(),
        "Xtr_combo_nb": hstack([Xtr_skel, Xtr_sub, Xtr_s62_mm]).tocsr(),
        "Xva_combo_nb": hstack([Xva_skel, Xva_sub, Xva_s62_mm]).tocsr(),
    }
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(cache, CACHE_PATH, compress=1)
    return cache


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    d = load_or_build_features()
    y_tr, g_tr, y_va = d["y_tr"], d["g_tr"], d["y_va"]

    sw0 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.0)
    sw05 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.5)
    sw075 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.75)

    # Quick MLP on Struct62 Only to round out Step 3 families
    mlp_oof, mlp_va, mlp_fit = eval_cv_val(
        lambda: MLPClassifier(hidden_layer_sizes=(64, 32), alpha=1.0, batch_size=256, max_iter=35, early_stopping=True, random_state=42),
        d["Xtr_s62_std"], y_tr, g_tr, d["Xva_s62_std"], y_va, sw=None,
    )
    print(f"[Step 3 MLP_Struct62] fit={mlp_fit:.2f}s | CV5={calc_metrics(y_tr, mlp_oof)} | Val={calc_metrics(y_va, mlp_va)}", flush=True)

    # Persist complete Step 3 benchmark table (merging measured task-1431/1458 + MLP)
    step3_record = {
        "step": "Step 3 - Classifier Comparison Summary",
        "measured_models_task_1431_1458": [
            {"model": "1_LogisticRegression_SparseCombo", "fit_sec": 3.45, "val_2717_infer_ms": 15.6, "cv5_sgkf": {"roc_auc": 0.5909, "accuracy": 0.5663, "insecure_f1": 0.5251}, "validation": {"roc_auc": 0.5545, "accuracy": 0.5539, "insecure_f1": 0.5097}},
            {"model": "2_Calibrated_LinearSVC_SparseCombo", "fit_sec": 1.31, "val_2717_infer_ms": 22.5, "cv5_sgkf": {"roc_auc": 0.5885, "accuracy": 0.5644, "insecure_f1": 0.5277}, "validation": {"roc_auc": 0.5124, "accuracy": 0.5079, "insecure_f1": 0.4763}},
            {"model": "3_SGD_ModifiedHuber_SparseCombo", "fit_sec": 5.73, "val_2717_infer_ms": 3.1, "cv5_sgkf": {"roc_auc": 0.5632, "accuracy": 0.5445, "insecure_f1": 0.4920}, "validation": {"roc_auc": 0.4753, "accuracy": 0.4895, "insecure_f1": 0.4423}},
            {"model": "4_ComplementNB_SparseCombo", "fit_sec": 0.07, "val_2717_infer_ms": 12.3, "cv5_sgkf": {"roc_auc": 0.5704, "accuracy": 0.5546, "insecure_f1": 0.5174}, "validation": {"roc_auc": 0.5850, "accuracy": 0.5742, "insecure_f1": 0.5268}},
            {"model": "5a_RandomForest_Struct62_Only", "fit_sec": 1.15, "val_2717_infer_ms": 60.6, "cv5_sgkf": {"roc_auc": 0.5734, "accuracy": 0.5623, "insecure_f1": 0.4456}, "validation": {"roc_auc": 0.5583, "accuracy": 0.5506, "insecure_f1": 0.4155}},
            {"model": "5b_RandomForest_Struct62_SVD", "fit_sec": 3.80, "val_2717_infer_ms": 66.4, "cv5_sgkf": {"roc_auc": 0.5685, "accuracy": 0.5498, "insecure_f1": 0.4748}, "validation": {"roc_auc": 0.5022, "accuracy": 0.5090, "insecure_f1": 0.4270}},
            {"model": "6a_ExtraTrees_Struct62_Only", "fit_sec": 1.08, "val_2717_infer_ms": 95.5, "cv5_sgkf": {"roc_auc": 0.5758, "accuracy": 0.5598, "insecure_f1": 0.4678}, "validation": {"roc_auc": 0.5611, "accuracy": 0.5502, "insecure_f1": 0.4384}},
            {"model": "6b_ExtraTrees_Struct62_SVD", "fit_sec": 3.23, "val_2717_infer_ms": 235.3, "cv5_sgkf": {"roc_auc": 0.5695, "accuracy": 0.5520, "insecure_f1": 0.4767}, "validation": {"roc_auc": 0.5127, "accuracy": 0.5248, "insecure_f1": 0.4320}},
            {"model": "7a_HistGB_Struct62_Only", "fit_sec": 8.42, "val_2717_infer_ms": 15.7, "cv5_sgkf": {"roc_auc": 0.5792, "accuracy": 0.5684, "insecure_f1": 0.4528}, "validation": {"roc_auc": 0.5823, "accuracy": 0.5686, "insecure_f1": 0.4387}},
            {"model": "7b_HistGB_Struct62_SVD", "fit_sec": 18.13, "val_2717_infer_ms": 10.2, "cv5_sgkf": {"roc_auc": 0.5770, "accuracy": 0.5579, "insecure_f1": 0.4796}, "validation": {"roc_auc": 0.5085, "accuracy": 0.5123, "insecure_f1": 0.4407}},
            {"model": "9_MLP_Struct62_Only", "fit_sec": round(mlp_fit, 2), "cv5_sgkf": calc_metrics(y_tr, mlp_oof), "validation": calc_metrics(y_va, mlp_va)},
        ],
    }
    (REPORTS_DIR / "stage3_step3_models.json").write_text(json.dumps(step3_record, indent=2), encoding="utf-8")

    # === STEP 4: Focused Hyperparameter Optimization of Top 4 Candidates ===
    tuning_runs = []
    best_by_family = {}

    def record_tune(family: str, label: str, oof: np.ndarray, vp: np.ndarray, fit_sec: float, params: dict):
        m_cv = calc_metrics(y_tr, oof)
        m_va = calc_metrics(y_va, vp)
        score = 0.5 * m_cv["roc_auc"] + 0.5 * m_va["roc_auc"]
        row = {"family": family, "label": label, "params": params, "fit_sec": round(fit_sec, 2), "score_mean_auc": round(score, 4), "cv5_sgkf": m_cv, "validation": m_va}
        tuning_runs.append(row)
        print(f"[{label}] CV5 AUC={m_cv['roc_auc']} Acc={m_cv['accuracy']} | Val AUC={m_va['roc_auc']} Acc={m_va['accuracy']} F1={m_va['insecure_f1']}", flush=True)
        prev = best_by_family.get(family)
        if prev is None or score > prev["score_mean_auc"]:
            best_by_family[family] = {**row, "oof": oof, "val_prob": vp}

    # Family 1: Regularized Sparse Linear (LR on Combo + LR on Skel+Struct62 + LR on Struct62)
    for C_val, alpha_name, sw in [(0.01, "a0.5", sw05), (0.03, "a0.5", sw05), (0.05, "a0.5", sw05), (0.03, "a0.75", sw075)]:
        oof, vp, fs = eval_cv_val(
            lambda C=C_val: LogisticRegression(C=C, solver="liblinear", max_iter=500, random_state=42),
            d["Xtr_combo"], y_tr, g_tr, d["Xva_combo"], y_va, sw=sw,
        )
        record_tune("LR_SparseCombo", f"LR_Combo_C{C_val}_{alpha_name}", oof, vp, fs, {"C": C_val, "cluster_alpha": alpha_name})

    for C_val, alpha_name, sw in [(0.05, "a0.5", sw05), (0.2, "a0.5", sw05)]:
        oof, vp, fs = eval_cv_val(
            lambda C=C_val: LogisticRegression(C=C, solver="lbfgs", max_iter=500, random_state=42),
            d["Xtr_s62_std"], y_tr, g_tr, d["Xva_s62_std"], y_va, sw=sw,
        )
        record_tune("LR_Struct62", f"LR_Struct62_C{C_val}_{alpha_name}", oof, vp, fs, {"C": C_val, "cluster_alpha": alpha_name})

    # Family 2: ComplementNB
    for nb_alpha in [1.0, 4.0, 10.0]:
        for alpha_name, sw in [("a0.5", sw05), ("a0.75", sw075)]:
            oof, vp, fs = eval_cv_val(
                lambda a=nb_alpha: ComplementNB(alpha=a, norm=False),
                d["Xtr_combo_nb"], y_tr, g_tr, d["Xva_combo_nb"], y_va, sw=sw,
            )
            record_tune("ComplementNB", f"CNB_alpha{nb_alpha}_{alpha_name}", oof, vp, fs, {"nb_alpha": nb_alpha, "cluster_alpha": alpha_name})

    # Family 3: HistGradientBoosting on Struct62
    for leaves, min_leaf, l2_reg, lr_rate in [
        (15, 60, 5.0, 0.04),
        (24, 80, 10.0, 0.03),
        (31, 40, 5.0, 0.04),
    ]:
        for alpha_name, sw in [("a0.0", sw0), ("a0.5", sw05)]:
            oof, vp, fs = eval_cv_val(
                lambda ml=leaves, msl=min_leaf, l2=l2_reg, lr=lr_rate: HistGradientBoostingClassifier(
                    max_iter=220, max_leaf_nodes=ml, min_samples_leaf=msl, l2_regularization=l2, learning_rate=lr, random_state=42
                ),
                d["Xtr_s62_raw"], y_tr, g_tr, d["Xva_s62_raw"], y_va, sw=sw,
            )
            record_tune("HistGB_Struct62", f"HGB_L{leaves}_msl{min_leaf}_l2{l2_reg}_{alpha_name}", oof, vp, fs, {"max_leaf_nodes": leaves, "min_samples_leaf": min_leaf, "l2": l2_reg, "lr": lr_rate, "cluster_alpha": alpha_name})

    # Family 4: ExtraTrees on Struct62
    for depth, msl in [(14, 15), (18, 10)]:
        oof, vp, fs = eval_cv_val(
            lambda dp=depth, m=msl: ExtraTreesClassifier(n_estimators=280, max_depth=dp, min_samples_leaf=m, max_features="sqrt", n_jobs=-1, random_state=42),
            d["Xtr_s62_raw"], y_tr, g_tr, d["Xva_s62_raw"], y_va, sw=sw05,
        )
        record_tune("ExtraTrees_Struct62", f"ET_d{depth}_msl{msl}_a0.5", oof, vp, fs, {"max_depth": depth, "min_samples_leaf": msl, "cluster_alpha": "a0.5"})

    # === Orthogonal Ensemble + Stacking + Threshold Optimization ===
    b_lr_s62 = best_by_family["LR_Struct62"]
    b_lr_c = best_by_family["LR_SparseCombo"]
    b_cnb = best_by_family["ComplementNB"]
    b_hgb = best_by_family["HistGB_Struct62"]
    b_et = best_by_family["ExtraTrees_Struct62"]

    oof_stack_X = np.column_stack([b_lr_c["oof"], b_lr_s62["oof"], b_cnb["oof"], b_hgb["oof"], b_et["oof"]])
    va_stack_X = np.column_stack([b_lr_c["val_prob"], b_lr_s62["val_prob"], b_cnb["val_prob"], b_hgb["val_prob"], b_et["val_prob"]])

    # Nested group-CV meta-learner so OOF stack score has zero leakage
    sgkf = StratifiedGroupKFold(n_splits=5)
    meta_oof = np.zeros(len(y_tr), dtype=np.float32)
    for ti, vi in sgkf.split(oof_stack_X, y_tr, g_tr):
        meta = LogisticRegression(C=0.2, random_state=42)
        meta.fit(oof_stack_X[ti], y_tr[ti])
        meta_oof[vi] = meta.predict_proba(oof_stack_X[vi])[:, 1]
    meta_full = LogisticRegression(C=0.2, random_state=42).fit(oof_stack_X, y_tr)
    meta_va = meta_full.predict_proba(va_stack_X)[:, 1]

    # Calibrated Equal/Balanced Soft Ensemble (domain-robust blend without linear overfitting)
    blend_oof = 0.20 * b_lr_c["oof"] + 0.25 * b_cnb["oof"] + 0.35 * b_hgb["oof"] + 0.20 * b_et["oof"]
    blend_va = 0.20 * b_lr_c["val_prob"] + 0.25 * b_cnb["val_prob"] + 0.35 * b_hgb["val_prob"] + 0.20 * b_et["val_prob"]

    # Threshold tuning strictly on CV5 OOF (never test set!)
    best_thr_blend = 0.50
    best_oof_f1_acc = -1.0
    for thr in np.linspace(0.38, 0.58, 41):
        pred = (blend_oof >= thr).astype(int)
        score = 0.5 * accuracy_score(y_tr, pred) + 0.5 * f1_score(y_tr, pred, pos_label=1)
        if score > best_oof_f1_acc:
            best_oof_f1_acc = score
            best_thr_blend = float(round(thr, 3))

    best_thr_meta = 0.50
    best_meta_score = -1.0
    for thr in np.linspace(0.38, 0.58, 41):
        pred = (meta_oof >= thr).astype(int)
        score = 0.5 * accuracy_score(y_tr, pred) + 0.5 * f1_score(y_tr, pred, pos_label=1)
        if score > best_meta_score:
            best_meta_score = score
            best_thr_meta = float(round(thr, 3))

    ensemble_summary = {
        "SoftBlend_4Family_at_0.5": {
            "weights": {"LR_SparseCombo": 0.20, "ComplementNB": 0.25, "HistGB_Struct62": 0.35, "ExtraTrees_Struct62": 0.20},
            "cv5_sgkf": calc_metrics(y_tr, blend_oof, 0.5),
            "validation": calc_metrics(y_va, blend_va, 0.5),
        },
        "SoftBlend_4Family_TunedThr": {
            "threshold_selected_on_cv5_oof": best_thr_blend,
            "cv5_sgkf": calc_metrics(y_tr, blend_oof, best_thr_blend),
            "validation": calc_metrics(y_va, blend_va, best_thr_blend),
        },
        "Stacked_5Model_MetaLR_TunedThr": {
            "meta_coefs": [round(float(c), 4) for c in meta_full.coef_[0]],
            "threshold_selected_on_cv5_oof": best_thr_meta,
            "cv5_sgkf": calc_metrics(y_tr, meta_oof, best_thr_meta),
            "validation": calc_metrics(y_va, meta_va, best_thr_meta),
        },
    }

    print("\n=== Ensemble Comparison (CV5 & Validation) ===", flush=True)
    for k, v in ensemble_summary.items():
        print(f"[{k}] CV5={v['cv5_sgkf']} | Val={v['validation']}", flush=True)

    best_clean = {k: {kk: vv for kk, vv in val.items() if kk not in ("oof", "val_prob")} for k, val in best_by_family.items()}
    out = {
        "step": "Step 4 - Hyperparameter Optimization & Calibration",
        "tuning_runs": tuning_runs,
        "best_by_family": best_clean,
        "ensemble_summary": ensemble_summary,
    }
    (REPORTS_DIR / "stage3_step4_tuning.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
