"""Step 3: Multi-family Classifier Comparison under strict commit_id isolation.

Compares linear, kernel/SVM, Naive Bayes, bagging trees, gradient-boosted trees,
neural (MLP), and heterogeneous ensembles using:
  - 5-fold StratifiedGroupKFold CV on group_isolated/train
  - Holdout evaluation on group_isolated/validation
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, hstack
from sklearn.calibration import CalibratedClassifierCV
from sklearn.decomposition import TruncatedSVD
from sklearn.ensemble import (
    ExtraTreesClassifier,
    GradientBoostingClassifier,
    HistGradientBoostingClassifier,
    RandomForestClassifier,
)
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression, SGDClassifier
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.naive_bayes import ComplementNB
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import MaxAbsScaler, MinMaxScaler, StandardScaler
from sklearn.svm import LinearSVC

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


def calc_metrics(y_true: np.ndarray, y_prob: np.ndarray, thr: float = 0.5) -> dict:
    y_pred = (y_prob >= thr).astype(int)
    return {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "insecure_f1": round(float(f1_score(y_true, y_pred, pos_label=1, zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
        "brier": round(float(brier_score_loss(y_true, np.clip(y_prob, 0.0, 1.0))), 4),
    }


def make_balanced_cluster_weights(y: np.ndarray, commit_ids: np.ndarray, alpha: float = 0.5) -> np.ndarray:
    counts = pd.Series(commit_ids).map(pd.Series(commit_ids).value_counts()).to_numpy()
    raw_w = 1.0 / np.power(counts, alpha) if alpha > 0 else np.ones(len(y), dtype=np.float64)
    w = np.empty_like(raw_w, dtype=np.float64)
    for cls in (0, 1):
        mask = y == cls
        w[mask] = raw_w[mask] * (len(y) / 2.0) / raw_w[mask].sum()
    return w


def run_cv_and_val(name: str, builder_fn, X_tr, y_tr, g_tr, X_va, y_va, sw=None, use_sw: bool = True) -> tuple[dict, np.ndarray, np.ndarray]:
    sgkf = StratifiedGroupKFold(n_splits=5)
    oof = np.zeros(len(y_tr), dtype=np.float32)
    t0 = time.perf_counter()
    for ti, vi in sgkf.split(X_tr, y_tr, g_tr):
        clf = builder_fn()
        if use_sw and sw is not None:
            clf.fit(X_tr[ti], y_tr[ti], sample_weight=sw[ti])
        else:
            clf.fit(X_tr[ti], y_tr[ti])
        oof[vi] = clf.predict_proba(X_tr[vi])[:, 1]

    full_clf = builder_fn()
    t_fit = time.perf_counter()
    if use_sw and sw is not None:
        full_clf.fit(X_tr, y_tr, sample_weight=sw)
    else:
        full_clf.fit(X_tr, y_tr)
    fit_sec = time.perf_counter() - t_fit

    t_inf = time.perf_counter()
    va_prob = full_clf.predict_proba(X_va)[:, 1]
    inf_ms = (time.perf_counter() - t_inf) * 1000.0

    res = {
        "model": name,
        "fit_sec": round(fit_sec, 2),
        "val_2717_infer_ms": round(inf_ms, 2),
        "cv5_sgkf": calc_metrics(y_tr, oof),
        "validation": calc_metrics(y_va, va_prob),
    }
    print(
        f"[{name}] fit={fit_sec:.2f}s inf={inf_ms:.1f}ms | CV5 AUC={res['cv5_sgkf']['roc_auc']} Acc={res['cv5_sgkf']['accuracy']} F1={res['cv5_sgkf']['insecure_f1']} "
        f"| Val AUC={res['validation']['roc_auc']} Acc={res['validation']['accuracy']} F1={res['validation']['insecure_f1']}",
        flush=True,
    )
    return res, oof, va_prob


def main() -> int:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    tr = pd.read_parquet(GROUP_DIR / "train.parquet")
    va = pd.read_parquet(GROUP_DIR / "validation.parquet")

    x_tr_raw = tr["func"].astype(str).tolist()
    y_tr = tr["target"].to_numpy(dtype=int)
    g_tr = tr["commit_id"].astype(str).to_numpy()
    x_va_raw = va["func"].astype(str).tolist()
    y_va = va["target"].to_numpy(dtype=int)
    sw05 = make_balanced_cluster_weights(y_tr, g_tr, alpha=0.5)

    # Extract clean Step 2 feature representations once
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

    sc_std = StandardScaler()
    Xtr_s62_std = sc_std.fit_transform(Xtr_s62_raw)
    Xva_s62_std = sc_std.transform(Xva_s62_raw)

    sc_mm = MinMaxScaler()
    Xtr_s62_mm = csr_matrix(np.clip(sc_mm.fit_transform(Xtr_s62_raw), 0.0, 1.0) * 0.5)
    Xva_s62_mm = csr_matrix(np.clip(sc_mm.transform(Xva_s62_raw), 0.0, 1.0) * 0.5)

    # Dense semantic SVD embeddings for tree & neural models
    svd_skel = TruncatedSVD(n_components=48, random_state=42)
    Xtr_svd_skel = svd_skel.fit_transform(Xtr_skel)
    Xva_svd_skel = svd_skel.transform(Xva_skel)

    svd_sub = TruncatedSVD(n_components=64, random_state=42)
    Xtr_svd_sub = svd_sub.fit_transform(Xtr_sub)
    Xva_svd_sub = svd_sub.transform(Xva_sub)

    Xtr_dense_tree = np.hstack([Xtr_s62_raw, Xtr_svd_skel, Xtr_svd_sub]).astype(np.float32)
    Xva_dense_tree = np.hstack([Xva_s62_raw, Xva_svd_skel, Xva_svd_sub]).astype(np.float32)
    Xtr_dense_mlp = StandardScaler().fit(Xtr_dense_tree).transform(Xtr_dense_tree)
    Xva_dense_mlp = StandardScaler().fit(Xtr_dense_tree).transform(Xva_dense_tree)

    Xtr_combo_sparse = hstack([Xtr_skel, Xtr_sub, csr_matrix(Xtr_s62_max * 0.35)]).tocsr()
    Xva_combo_sparse = hstack([Xva_skel, Xva_sub, csr_matrix(Xva_s62_max * 0.35)]).tocsr()
    Xtr_combo_nb = hstack([Xtr_skel, Xtr_sub, Xtr_s62_mm]).tocsr()
    Xva_combo_nb = hstack([Xva_skel, Xva_sub, Xva_s62_mm]).tocsr()

    results = []
    oof_store = {}
    val_store = {}

    # 1. Logistic Regression (Sparse Combo)
    r, oof, vp = run_cv_and_val(
        "1_LogisticRegression_SparseCombo",
        lambda: LogisticRegression(C=0.05, solver="liblinear", max_iter=500, random_state=42),
        Xtr_combo_sparse, y_tr, g_tr, Xva_combo_sparse, y_va, sw=sw05,
    )
    results.append(r); oof_store["lr_combo"] = oof; val_store["lr_combo"] = vp

    # 2. Calibrated LinearSVC (Sparse Combo)
    r, oof, vp = run_cv_and_val(
        "2_Calibrated_LinearSVC_SparseCombo",
        lambda: CalibratedClassifierCV(LinearSVC(C=0.03, random_state=42, max_iter=2000), cv=3, method="sigmoid"),
        Xtr_combo_sparse, y_tr, g_tr, Xva_combo_sparse, y_va, sw=sw05,
    )
    results.append(r); oof_store["svc_combo"] = oof; val_store["svc_combo"] = vp

    # 3. SGDClassifier (modified_huber, ElasticNet)
    r, oof, vp = run_cv_and_val(
        "3_SGD_ModifiedHuber_SparseCombo",
        lambda: SGDClassifier(loss="modified_huber", penalty="elasticnet", alpha=2e-4, l1_ratio=0.15, max_iter=1000, tol=1e-3, random_state=42),
        Xtr_combo_sparse, y_tr, g_tr, Xva_combo_sparse, y_va, sw=sw05,
    )
    results.append(r); oof_store["sgd_combo"] = oof; val_store["sgd_combo"] = vp

    # 4. Complement Naive Bayes (Non-negative Sparse Combo)
    r, oof, vp = run_cv_and_val(
        "4_ComplementNB_SparseCombo",
        lambda: ComplementNB(alpha=2.0),
        Xtr_combo_nb, y_tr, g_tr, Xva_combo_nb, y_va, sw=sw05,
    )
    results.append(r); oof_store["cnb_combo"] = oof; val_store["cnb_combo"] = vp

    # 5. Random Forest (Struct62 Only & Struct62 + SVD)
    r, oof, vp = run_cv_and_val(
        "5a_RandomForest_Struct62_Only",
        lambda: RandomForestClassifier(n_estimators=200, max_depth=14, min_samples_leaf=15, max_features="sqrt", n_jobs=-1, random_state=42),
        Xtr_s62_raw, y_tr, g_tr, Xva_s62_raw, y_va, sw=sw05,
    )
    results.append(r); oof_store["rf_s62"] = oof; val_store["rf_s62"] = vp

    r, oof, vp = run_cv_and_val(
        "5b_RandomForest_Struct62_SVD",
        lambda: RandomForestClassifier(n_estimators=200, max_depth=14, min_samples_leaf=15, max_features="sqrt", n_jobs=-1, random_state=42),
        Xtr_dense_tree, y_tr, g_tr, Xva_dense_tree, y_va, sw=sw05,
    )
    results.append(r); oof_store["rf_tree"] = oof; val_store["rf_tree"] = vp

    # 6. Extra Trees (Struct62 only & Struct62+SVD)
    r, oof, vp = run_cv_and_val(
        "6a_ExtraTrees_Struct62_Only",
        lambda: ExtraTreesClassifier(n_estimators=300, max_depth=16, min_samples_leaf=12, max_features="sqrt", n_jobs=-1, random_state=42),
        Xtr_s62_raw, y_tr, g_tr, Xva_s62_raw, y_va, sw=sw05,
    )
    results.append(r); oof_store["et_s62"] = oof; val_store["et_s62"] = vp

    r, oof, vp = run_cv_and_val(
        "6b_ExtraTrees_Struct62_SVD",
        lambda: ExtraTreesClassifier(n_estimators=300, max_depth=16, min_samples_leaf=12, max_features="sqrt", n_jobs=-1, random_state=42),
        Xtr_dense_tree, y_tr, g_tr, Xva_dense_tree, y_va, sw=sw05,
    )
    results.append(r); oof_store["et_tree"] = oof; val_store["et_tree"] = vp

    # 7. HistGradientBoosting (Struct62 only & Struct62+SVD)
    r, oof, vp = run_cv_and_val(
        "7a_HistGB_Struct62_Only",
        lambda: HistGradientBoostingClassifier(max_iter=200, max_leaf_nodes=24, min_samples_leaf=60, learning_rate=0.04, l2_regularization=5.0, random_state=42),
        Xtr_s62_raw, y_tr, g_tr, Xva_s62_raw, y_va, sw=sw05,
    )
    results.append(r); oof_store["hgb_s62"] = oof; val_store["hgb_s62"] = vp

    r, oof, vp = run_cv_and_val(
        "7b_HistGB_Struct62_SVD",
        lambda: HistGradientBoostingClassifier(max_iter=200, max_leaf_nodes=24, min_samples_leaf=60, learning_rate=0.04, l2_regularization=5.0, random_state=42),
        Xtr_dense_tree, y_tr, g_tr, Xva_dense_tree, y_va, sw=sw05,
    )
    results.append(r); oof_store["hgb_tree"] = oof; val_store["hgb_tree"] = vp

    # 8. Classic GradientBoosting (shallow exact trees on Struct62, sqrt features for speed)
    r, oof, vp = run_cv_and_val(
        "8_GradientBoosting_Struct62",
        lambda: GradientBoostingClassifier(n_estimators=80, max_depth=3, max_features="sqrt", subsample=0.8, learning_rate=0.06, random_state=42),
        Xtr_s62_raw, y_tr, g_tr, Xva_s62_raw, y_va, sw=sw05,
    )
    results.append(r); oof_store["gb_s62"] = oof; val_store["gb_s62"] = vp

    # 9. Lightweight MLP Neural Net (Struct62 Only)
    r, oof, vp = run_cv_and_val(
        "9_MLP_Struct62_Only",
        lambda: MLPClassifier(hidden_layer_sizes=(64, 32), alpha=1.0, batch_size=256, max_iter=35, early_stopping=True, random_state=42),
        Xtr_s62_std, y_tr, g_tr, Xva_s62_std, y_va, sw=None, use_sw=False,
    )
    results.append(r); oof_store["mlp_s62"] = oof; val_store["mlp_s62"] = vp

    # 10. Orthogonal Blend Checks (Pure average of best diverse model probabilities)
    blend_oof = 0.35 * oof_store["lr_combo"] + 0.30 * oof_store["cnb_combo"] + 0.35 * oof_store["hgb_s62"]
    blend_val = 0.35 * val_store["lr_combo"] + 0.30 * val_store["cnb_combo"] + 0.35 * val_store["hgb_s62"]
    blend_res = {
        "model": "10_SoftBlend_LR_ComplementNB_HistGB",
        "fit_sec": 0.0,
        "val_2717_infer_ms": 0.0,
        "cv5_sgkf": calc_metrics(y_tr, blend_oof),
        "validation": calc_metrics(y_va, blend_val),
    }
    results.append(blend_res)
    print(
        f"[{blend_res['model']}] | CV5 AUC={blend_res['cv5_sgkf']['roc_auc']} Acc={blend_res['cv5_sgkf']['accuracy']} F1={blend_res['cv5_sgkf']['insecure_f1']} "
        f"| Val AUC={blend_res['validation']['roc_auc']} Acc={blend_res['validation']['accuracy']} F1={blend_res['validation']['insecure_f1']}",
        flush=True,
    )

    out = {"step": "Step 3 - Classifier Comparison", "models": results}
    (REPORTS_DIR / "stage3_step3_models.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
