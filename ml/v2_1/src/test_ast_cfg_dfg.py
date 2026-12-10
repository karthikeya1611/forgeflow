"""Unit & speed test for Tree-sitter AST + CFG + Def-Use analyzer (Phases 2-5)."""
from __future__ import annotations

import sys
import time
from pathlib import Path

import pandas as pd

SRC_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SRC_DIR))

from ast_cfg_dfg import AST_CFG_DFG_FEATURE_NAMES, analyze_function_ast_cfg_dfg


def main() -> int:
    sample_vec, _, _ = analyze_function_ast_cfg_dfg("int f(){return 0;}")
    assert len(AST_CFG_DFG_FEATURE_NAMES) == len(sample_vec), (
        len(AST_CFG_DFG_FEATURE_NAMES),
        len(sample_vec),
    )

    cases = {
        "non_aborting_guard": 'void f(int *buf, int idx, int sz) { if (idx < 0 || idx >= sz) { fprintf(stderr, "bad"); } buf[idx] = 1; }',
        "aborting_guard": "int f(int *buf, int idx, int sz) { if (idx < 0 || idx >= sz) { return -1; } buf[idx] = 1; return 0; }",
        "av_freep_safe": "void vp8_free(AVCtx *ctx) { av_freep(&ctx->a); av_freep(&ctx->b); av_freep(&ctx->c); }",
        "alias_uaf": "int f(Node *p) { Node *q = p; free(p); return q->val; }",
        "deref_before_null": "int f(Node *p) { int x = p->val; if (!p) return -1; return x; }",
        "guarded_memcpy": "int f(char *dst, const char *src, size_t len) { if (len >= 64) return -1; memcpy(dst, src, len); return 0; }",
        "unguarded_memcpy": "int f(char *dst, const char *src, size_t len) { memcpy(dst, src, len); return 0; }",
        "cpp_fn": "int foo(std::vector<int>& v) { return v.empty() ? 0 : v[0]; }",
        "broken_syntax": "int broken( { int x = ;",
    }

    diags = {}
    for name, code in cases.items():
        _, diag, _ = analyze_function_ast_cfg_dfg(code)
        diags[name] = diag
        print(f"[{name}] {diag}")

    # Assert critical semantic behaviors (Phases 3 & 4)
    assert diags["non_aborting_guard"]["non_aborting_checks"] == 1
    assert diags["non_aborting_guard"]["unguarded_array_access"] == 1
    assert diags["aborting_guard"]["aborting_guards"] == 1
    assert diags["aborting_guard"]["guarded_array_access"] == 1
    assert diags["av_freep_safe"]["safe_nullifying_free_count"] == 3
    assert diags["av_freep_safe"]["unpaired_raw_free_no_null"] == 0
    assert diags["alias_uaf"]["use_after_free_risk"] >= 1
    assert diags["deref_before_null"]["deref_before_null_check"] >= 1
    assert diags["guarded_memcpy"]["guarded_copy_sink"] == 1
    assert diags["unguarded_memcpy"]["unguarded_copy_sink"] == 1
    assert diags["cpp_fn"]["used_cpp"] is True and diags["cpp_fn"]["parse_has_error"] is False
    assert diags["broken_syntax"]["parse_has_error"] is True

    tr = pd.read_parquet(
        Path(__file__).resolve().parents[2] / "data" / "processed" / "group_isolated" / "train.parquet"
    )["func"].astype(str).tolist()[:1000]
    t0 = time.perf_counter()
    res = [analyze_function_ast_cfg_dfg(c) for c in tr]
    dt = time.perf_counter() - t0
    errs = sum(1 for _, d, _ in res if d["parse_has_error"])
    print(f"1000 real Devign functions parsed in {dt:.2f}s ({dt:.2f} ms/func), parse_has_error={errs}/1000")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
