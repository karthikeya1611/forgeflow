"""Unit & regression tests for localized sink-anchored program slicing."""
from __future__ import annotations

import sys
import time
from pathlib import Path

REPO = Path(r"c:\Users\laksh\OneDrive\ドキュメント\Desktop\forgeflow")
sys.path.insert(0, str(REPO / "ml" / "v2_2" / "src"))

from program_slicer import SLICE_FEATURE_NAMES, extract_sink_anchored_slice  # noqa: E402


def main() -> int:
    # 1. Long boilerplate + localized unguarded memcpy deep inside
    boiler = "\n".join([f"    log_step_{i} = {i};" for i in range(40)])
    fn_long_bug = f"int process_pkt(char *dst, const char *src, size_t n) {{\n{boiler}\n    memcpy(dst, src, n);\n    return 0;\n}}"
    r1 = extract_sink_anchored_slice(fn_long_bug)
    assert r1["diag"]["slice_stmts"] < 10, f"Slice failed to filter boilerplate: {r1['diag']}"
    assert r1["diag"]["copy_unguarded"] == 1
    assert "memcpy(dst, src, n);" in r1["slice_text"]
    assert "log_step_20" not in r1["slice_text"]

    # 2. Aborting guard protects exact length & destination
    fn_guarded = """int process_pkt_safe(char *dst, const char *src, size_t n, size_t cap) {
        if (!dst || n >= cap) return -1;
        memcpy(dst, src, n);
        return 0;
    }"""
    r2 = extract_sink_anchored_slice(fn_guarded)
    assert r2["diag"]["copy_guarded"] == 1 and r2["diag"]["copy_unguarded"] == 0
    assert r2["diag"]["aborting_guards"] >= 1

    # 3. Non-aborting log check does NOT protect array subscript
    fn_nonabort = """void set_val(int *arr, int idx, int size, int v) {
        if (idx < 0 || idx >= size) {
            fprintf(stderr, "invalid idx");
        }
        arr[idx] = v;
    }"""
    r3 = extract_sink_anchored_slice(fn_nonabort)
    assert r3["diag"]["non_aborting_checks"] >= 1
    assert r3["diag"]["array_unguarded"] == 1

    # 4. Safe av_freep(&p) nullifying semantics + UAF vs safe check
    fn_av_freep = """void cleanup(AVCtx *c) {
        av_freep(&c->buf);
        av_freep(&c->buf);
    }"""
    r4 = extract_sink_anchored_slice(fn_av_freep)
    assert r4["diag"]["safe_null_free"] == 2
    assert r4["diag"]["double_free_events"] == 0

    # 5. Macro guard recognition (TF_LITE_ENSURE, ARRAY_SIZE)
    fn_macro = """void copy_fixed(int *dst, const int *src) {
        TF_LITE_ENSURE_EQ(ctx, NumInputs(node), 1);
        for (size_t i = 0; i < ARRAY_SIZE(dst); i++) dst[i] = src[i];
    }"""
    r5 = extract_sink_anchored_slice(fn_macro)
    assert r5["diag"]["safe_macro_guards"] >= 1

    # 6. Pointer alias Use-After-Free & Integer overflow into alloc
    fn_uaf_int = """int alloc_and_use(size_t count) {
        size_t sz = count * 16 + 8;
        char *p = malloc(sz);
        char *q = p;
        free(p);
        q[0] = 'x';
        return 0;
    }"""
    r6 = extract_sink_anchored_slice(fn_uaf_int)
    assert r6["diag"]["alloc_arith_risk"] >= 1
    assert r6["diag"]["uaf_events"] >= 1
    assert len(r6["features"]) == len(SLICE_FEATURE_NAMES)

    # 7. Speed benchmark on 500 real Devign functions
    import pandas as pd
    df = pd.read_parquet(REPO / "ml" / "v2_2" / "data" / "devign_val_canonical.parquet").head(500)
    t0 = time.perf_counter()
    for c in df["func"]:
        extract_sink_anchored_slice(c)
    dt = time.perf_counter() - t0
    print(f"All 6 slice unit tests PASSED | 500 real Devign functions sliced in {dt:.2f}s ({dt/500*1000:.2f} ms/func)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
