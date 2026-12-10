"""Modular C vulnerability feature extractors and code canonicalizers (Stage 3)."""

from __future__ import annotations

import math
import re
from collections import Counter

import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin

C_PRESERVED_TOKENS = frozenset(
    {
        "auto", "break", "case", "char", "const", "continue", "default", "do",
        "double", "else", "enum", "extern", "float", "for", "goto", "if",
        "inline", "int", "long", "register", "restrict", "return", "short",
        "signed", "sizeof", "static", "struct", "switch", "typedef", "union",
        "unsigned", "void", "volatile", "while", "_Bool", "bool", "true", "false",
        "size_t", "ssize_t", "ptrdiff_t", "intptr_t", "uintptr_t", "off_t",
        "int8_t", "int16_t", "int32_t", "int64_t",
        "uint8_t", "uint16_t", "uint32_t", "uint64_t",
        "malloc", "calloc", "realloc", "alloca", "free",
        "memcpy", "memmove", "memset", "memcmp", "memchr", "bcopy", "bzero",
        "strcpy", "strncpy", "strcat", "strncat", "strcmp", "strncmp", "strlen", "strnlen",
        "strdup", "strndup", "strchr", "strrchr", "strstr", "strtok", "strlcpy", "strlcat",
        "sprintf", "vsprintf", "snprintf", "vsnprintf", "asprintf", "vasprintf",
        "printf", "fprintf", "vprintf", "vfprintf", "sscanf", "scanf", "fscanf", "gets", "fgets",
        "read", "write", "fread", "fwrite", "open", "fopen", "close", "fclose", "lseek", "fseek",
        "system", "popen", "exec", "execl", "execv", "execve",
        "assert", "abort", "exit", "perror", "strerror",
        "NULL", "nullptr", "EOF", "EINVAL", "ENOMEM", "EFAULT", "ERANGE", "EIO", "EAGAIN",
        "INT_MAX", "INT_MIN", "UINT_MAX", "SIZE_MAX", "UINT32_MAX", "INT32_MAX", "INT64_MAX",
        "av_malloc", "av_mallocz", "av_calloc", "av_realloc", "av_realloc_array",
        "av_free", "av_freep", "av_strdup", "av_strlcpy", "av_strlcat", "av_assert0", "av_assert1", "av_assert2",
        "g_malloc", "g_malloc0", "g_new", "g_new0", "g_realloc", "g_free", "g_strdup", "g_assert",
        "qemu_malloc", "qemu_mallocz", "qemu_free", "pstrcpy", "pstrcat",
    }
)

UNSAFE_STR_SET = frozenset({"strcpy", "strcat", "sprintf", "vsprintf", "gets", "scanf", "sscanf", "fscanf", "bcopy", "alloca", "system", "popen"})
BOUNDED_STR_SET = frozenset({"strncpy", "strncat", "snprintf", "vsnprintf", "strlcpy", "strlcat", "fgets", "av_strlcpy", "av_strlcat", "pstrcpy", "pstrcat"})
RAW_MEM_SET = frozenset({"memcpy", "memmove", "memset", "bzero"})
ALLOC_SET = frozenset({"malloc", "calloc", "realloc", "alloca", "strdup", "strndup", "av_malloc", "av_mallocz", "av_calloc", "av_realloc", "av_realloc_array", "av_strdup", "g_malloc", "g_malloc0", "g_new", "g_new0", "g_realloc", "g_strdup", "qemu_malloc", "qemu_mallocz"})
FREE_SET = frozenset({"free", "av_free", "av_freep", "g_free", "qemu_free"})
BOUNDS_NULL_SET = frozenset({"sizeof", "NULL", "nullptr", "assert", "g_assert", "av_assert0", "av_assert1", "av_assert2", "EINVAL", "ENOMEM", "ERANGE", "EFAULT", "INT_MAX", "UINT_MAX", "SIZE_MAX"})
SIGNED_TYPE_SET = frozenset({"int", "short", "long", "char", "ssize_t", "off_t", "int8_t", "int16_t", "int32_t", "int64_t"})
UNSIGNED_TYPE_SET = frozenset({"unsigned", "size_t", "uint8_t", "uint16_t", "uint32_t", "uint64_t", "uintptr_t"})
C_CONTROL_KW = frozenset({"if", "for", "while", "switch", "sizeof", "return", "defined"})
TYPE_CAST_TOKENS = frozenset({"void", "char", "short", "int", "long", "size_t", "ssize_t", "uint8_t", "uint16_t", "uint32_t", "uint64_t", "int8_t", "int16_t", "int32_t", "int64_t"})
ERR_CONST_TOKENS = frozenset({"NULL", "nullptr", "false", "EINVAL", "ENOMEM", "AVERROR"})

CODE_TOKEN_RE = re.compile(
    r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|'
    r"0[xX][0-9a-fA-F]+[uUlL]*|[0-9]+(?:\.[0-9]+)?[uUlLfF]*|"
    r"[A-Za-z_][A-Za-z0-9_]*|"
    r"->|<<=|>>=|<<|>>|\+\+|--|==|!=|<=|>=|&&|\|\||[+\-*/%&|^]=|"
    r"[{}()\[\];.,*&|+\-/%=<>!~^?:]"
)
COMMENT_RE = re.compile(r"/\*.*?\*/|//[^\n]*", re.S)


def abstract_c_code(code: str, max_vocab_ids: int = 16) -> str:
    stripped = COMMENT_RE.sub(" ", str(code))
    id_map: dict[str, str] = {}
    out_tokens: list[str] = []

    for tok in CODE_TOKEN_RE.findall(stripped):
        c0 = tok[0]
        if c0 == '"' or c0 == "'":
            out_tokens.append("<STR>" if c0 == '"' else "<CHR>")
        elif c0.isdigit():
            if tok.startswith(("0x", "0X")):
                out_tokens.append("<HEX>")
            elif tok in ("0", "1", "2", "4", "8", "16", "32", "64"):
                out_tokens.append(tok)
            else:
                out_tokens.append("<NUM>")
        elif c0.isalpha() or c0 == "_":
            if tok in C_PRESERVED_TOKENS:
                out_tokens.append(tok)
            else:
                slot = id_map.get(tok)
                if slot is None:
                    slot = f"ID{min(len(id_map), max_vocab_ids)}"
                    id_map[tok] = slot
                out_tokens.append(slot)
        else:
            out_tokens.append(tok)

    return " ".join(out_tokens)


def c_syntax_skeleton(code: str) -> str:
    stripped = COMMENT_RE.sub(" ", str(code))
    tokens = CODE_TOKEN_RE.findall(stripped)
    out: list[str] = []
    n = len(tokens)
    for i, tok in enumerate(tokens):
        nxt = tokens[i + 1] if i + 1 < n else ""
        c0 = tok[0]
        if c0 == '"' or c0 == "'":
            out.append("<STR>" if c0 == '"' else "<CHR>")
        elif c0.isdigit():
            out.append("0" if tok == "0" else ("1" if tok == "1" else "<NUM>"))
        elif c0.isalpha() or c0 == "_":
            if tok in C_PRESERVED_TOKENS:
                out.append(tok)
            elif nxt == "(":
                out.append("<CALL>")
            else:
                out.append("<VAR>")
        else:
            out.append(tok)
    return " ".join(out)


def split_c_subtokens(code: str) -> str:
    stripped = COMMENT_RE.sub(" ", str(code))
    out: list[str] = []
    for tok in CODE_TOKEN_RE.findall(stripped):
        c0 = tok[0]
        if c0 == '"' or c0 == "'" or c0.isdigit():
            continue
        if c0.isalpha() or c0 == "_":
            for part in tok.split("_"):
                if not part:
                    continue
                subparts = re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?=[A-Z]|$)|[0-9]+", part)
                if subparts:
                    for sp in subparts:
                        low = sp.lower()
                        if len(low) >= 2:
                            out.append(low)
                else:
                    low = part.lower()
                    if len(low) >= 2:
                        out.append(low)
        else:
            out.append(tok)
    return " ".join(out)


class CCodeAbstractor(BaseEstimator, TransformerMixin):
    def __init__(self, max_vocab_ids: int = 16):
        self.max_vocab_ids = max_vocab_ids

    def fit(self, X, y=None):
        return self

    def transform(self, X):
        return [abstract_c_code(c, max_vocab_ids=self.max_vocab_ids) for c in X]


STRUCTURAL_FEATURE_NAMES = [
    "log_char_len", "log_line_count", "log_non_empty_lines", "avg_line_len", "log_max_line_len",
    "log_comment_chars", "comment_ratio", "max_brace_depth", "mean_brace_depth", "max_paren_depth",
    "log_semicolons", "log_if_count", "log_else_count", "log_loop_count", "log_switch_case_count",
    "log_goto_count", "log_return_count", "log_neg_or_null_return_count", "log_cyclomatic_complexity",
    "complexity_per_line", "log_unsafe_str_buf_calls", "log_bounded_str_buf_calls", "log_raw_mem_copy_calls",
    "log_alloc_calls", "log_free_calls", "alloc_minus_free", "log_bounds_null_tokens", "log_null_guards",
    "log_ptr_deref_ops", "log_array_idx_ops", "log_bit_shifts", "log_logic_ops", "log_ternary_ops",
    "log_signed_types", "log_unsigned_types", "signed_to_unsigned_ratio", "log_casts",
    "realloc_self_assign_count", "alloc_or_copy_with_arith_count", "free_without_immediate_null_ratio",
    "unsafe_to_safe_str_ratio", "ptr_ops_per_line", "array_idx_per_bounds_check",
    "null_guards_per_ptr_op", "guard_density_per_branch", "sig_param_count", "sig_ptr_param_count",
    "log_distinct_identifiers", "log_total_calls", "log_hex_constants", "param_ptr_ratio",
    "identifier_reuse_ratio",
    "log_bound_comparisons", "comparisons_per_array_idx", "log_ptr_increments", "log_early_guards",
    "early_guard_per_call", "log_goto_error_cleanup", "switch_without_default", "sizeof_in_alloc_or_copy",
    "lock_imbalance", "whitespace_tab_ratio",
]


def _brace_and_paren_stats(code: str) -> tuple[int, float, int]:
    depth = 0
    max_b = 0
    p_depth = 0
    max_p = 0
    depth_sum = 0
    lines = 1
    for ch in code:
        if ch == "{":
            depth += 1
            if depth > max_b:
                max_b = depth
        elif ch == "}":
            if depth > 0:
                depth -= 1
        elif ch == "(":
            p_depth += 1
            if p_depth > max_p:
                max_p = p_depth
        elif ch == ")":
            if p_depth > 0:
                p_depth -= 1
        elif ch == "\n":
            lines += 1
            depth_sum += depth
    return max_b, float(depth_sum / max(lines, 1)), max_p


def _signature_stats(code_no_comments: str) -> tuple[int, int]:
    open_p = code_no_comments.find("(")
    if open_p == -1:
        return 0, 0
    depth = 0
    close_p = -1
    for idx in range(open_p, min(len(code_no_comments), open_p + 1200)):
        c = code_no_comments[idx]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                close_p = idx
                break
    if close_p <= open_p:
        return 0, 0
    params_str = code_no_comments[open_p + 1 : close_p].strip()
    if not params_str or params_str == "void":
        return 0, 0
    parts = [p.strip() for p in params_str.split(",") if p.strip()]
    ptr_params = sum(1 for p in parts if "*" in p or "[]" in p)
    return len(parts), ptr_params


def extract_c_security_features_single(code: str) -> list[float]:
    """Single-pass lexical + AST-proxy feature extraction (fast & domain-invariant)."""
    s = str(code)
    char_len = max(1, len(s))
    raw_lines = s.split("\n")
    line_count = max(1, len(raw_lines))
    non_empty_lines = max(1, sum(1 for ln in raw_lines if ln.strip()))
    line_lengths = [len(ln) for ln in raw_lines]
    avg_line_len = float(sum(line_lengths) / line_count)
    max_line_len = float(max(line_lengths) if line_lengths else 0)
    tab_count = s.count("\t")

    comment_chars = 0
    if "/*" in s or "//" in s:
        no_comments = COMMENT_RE.sub(lambda m: "", s)
        comment_chars = max(0, len(s) - len(no_comments))
    else:
        no_comments = s

    max_b, mean_b, max_p = _brace_and_paren_stats(no_comments)
    sig_params, sig_ptr_params = _signature_stats(no_comments)

    tokens = CODE_TOKEN_RE.findall(no_comments)
    cnt = Counter(tokens)

    # Single token-stream scan for context-sensitive AST/security patterns
    n_tok = len(tokens)
    ptr_ops = cnt["->"]
    neg_returns = 0
    null_guards = 0
    early_guards = 0
    casts = 0
    realloc_self = 0
    alloc_arith = 0
    sizeof_call = 0
    free_total = 0
    free_no_null = 0
    goto_err = 0
    has_default = 0
    locks = 0
    unlocks = 0
    total_calls = 0
    hex_consts = 0
    idents_total = 0
    ident_set: set[str] = set()

    for i, tok in enumerate(tokens):
        c0 = tok[0]
        prv = tokens[i - 1] if i > 0 else ""
        nxt = tokens[i + 1] if i + 1 < n_tok else ""

        if c0 == "(":
            if i + 2 < n_tok and tokens[i + 1] in TYPE_CAST_TOKENS:
                if tokens[i + 2] == ")" or (tokens[i + 2] == "*" and i + 3 < n_tok and tokens[i + 3] == ")"):
                    casts += 1
        elif c0 == "*":
            if nxt and (nxt[0].isalpha() or nxt[0] in ("_", "(")) and prv not in TYPE_CAST_TOKENS:
                ptr_ops += 1
        elif c0 == "0" and len(tok) > 2 and tok[1] in ("x", "X"):
            hex_consts += 1
        elif c0.isalpha() or c0 == "_":
            if tok not in C_PRESERVED_TOKENS:
                idents_total += 1
                ident_set.add(tok)
            if nxt == "(" and tok not in C_CONTROL_KW:
                total_calls += 1

            if "mutex_lock" in tok or "spin_lock" in tok or tok == "lock_bh":
                locks += 1
            elif "mutex_unlock" in tok or "spin_unlock" in tok or tok == "unlock_bh":
                unlocks += 1

            if tok == "default" and nxt == ":":
                has_default += 1
            elif tok == "goto" and nxt:
                low_n = nxt.lower()
                if any(k in low_n for k in ("err", "fail", "out", "clean", "exit", "done", "end")):
                    goto_err += 1
            elif tok == "return" and nxt:
                if nxt == "-" or nxt in ERR_CONST_TOKENS:
                    neg_returns += 1
            elif tok == "if" and nxt == "(":
                # Inspect short condition up to matching )
                end_i = min(n_tok, i + 14)
                cond = tokens[i + 2 : end_i]
                if cond and (cond[0] == "!" or "NULL" in cond or "nullptr" in cond):
                    null_guards += 1
                # Check if condition ends with ) followed by return/goto/{ return/goto
                d = 0
                for j in range(i + 1, min(n_tok - 1, i + 25)):
                    if tokens[j] == "(":
                        d += 1
                    elif tokens[j] == ")":
                        d -= 1
                        if d == 0:
                            after = tokens[j + 1 : j + 3]
                            if "return" in after or "goto" in after:
                                early_guards += 1
                            break
            elif tok in ALLOC_SET or tok in RAW_MEM_SET:
                if nxt == "(":
                    d = 0
                    for j in range(i + 1, min(n_tok, i + 30)):
                        tj = tokens[j]
                        if tj == "(":
                            d += 1
                        elif tj == ")":
                            d -= 1
                            if d == 0:
                                break
                        elif tj == "sizeof":
                            sizeof_call += 1
                        elif tj in ("+", "*", "<<"):
                            alloc_arith += 1
                    if tok in ("realloc", "av_realloc", "g_realloc") and i >= 2 and tokens[i - 1] == "=":
                        lhs = tokens[i - 2]
                        if lhs in tokens[i + 2 : i + 6]:
                            realloc_self += 1
            elif tok in FREE_SET and nxt == "(":
                free_total += 1
                if i + 4 < n_tok and tokens[i + 3] == ")" and tokens[i + 4] == ";":
                    var = tokens[i + 2]
                    tail = tokens[i + 5 : i + 18]
                    has_null = any(
                        tail[k] == var and k + 2 < len(tail) and tail[k + 1] == "=" and tail[k + 2] in ("NULL", "nullptr", "0")
                        for k in range(len(tail))
                    )
                    if not has_null:
                        free_no_null += 1

    semicolons = cnt[";"]
    ifs = cnt["if"]
    elses = cnt["else"]
    loops = cnt["for"] + cnt["while"] + cnt["do"]
    switches_hdr = cnt["switch"]
    switches = switches_hdr + cnt["case"]
    gotos = cnt["goto"]
    returns = cnt["return"]
    logic_ops = cnt["&&"] + cnt["||"]
    ternary_ops = cnt["?"]
    cyclomatic = 1.0 + ifs + loops + switches + logic_ops + ternary_ops

    unsafe_str = sum(cnt[k] for k in UNSAFE_STR_SET)
    bounded_str = sum(cnt[k] for k in BOUNDED_STR_SET)
    raw_mem = sum(cnt[k] for k in RAW_MEM_SET)
    allocs = sum(cnt[k] for k in ALLOC_SET)
    frees = sum(cnt[k] for k in FREE_SET)
    bounds_null = sum(cnt[k] for k in BOUNDS_NULL_SET)
    array_idx = cnt["["]
    bit_shifts = cnt["<<"] + cnt[">>"]
    signed_t = sum(cnt[k] for k in SIGNED_TYPE_SET)
    unsigned_t = sum(cnt[k] for k in UNSIGNED_TYPE_SET)
    bound_cmps = cnt["<"] + cnt[">"] + cnt["<="] + cnt[">="]
    ptr_incs = cnt["++"] + cnt["--"] + cnt["+="] + cnt["-="]
    distinct_idents = len(ident_set)

    return [
        float(math.log1p(char_len)),
        float(math.log1p(line_count)),
        float(math.log1p(non_empty_lines)),
        float(avg_line_len),
        float(math.log1p(max_line_len)),
        float(math.log1p(comment_chars)),
        float(comment_chars / char_len),
        float(max_b),
        float(mean_b),
        float(max_p),
        float(math.log1p(semicolons)),
        float(math.log1p(ifs)),
        float(math.log1p(elses)),
        float(math.log1p(loops)),
        float(math.log1p(switches)),
        float(math.log1p(gotos)),
        float(math.log1p(returns)),
        float(math.log1p(neg_returns)),
        float(math.log1p(cyclomatic)),
        float(cyclomatic / non_empty_lines),
        float(math.log1p(unsafe_str)),
        float(math.log1p(bounded_str)),
        float(math.log1p(raw_mem)),
        float(math.log1p(allocs)),
        float(math.log1p(frees)),
        float(allocs - frees),
        float(math.log1p(bounds_null)),
        float(math.log1p(null_guards)),
        float(math.log1p(ptr_ops)),
        float(math.log1p(array_idx)),
        float(math.log1p(bit_shifts)),
        float(math.log1p(logic_ops)),
        float(math.log1p(ternary_ops)),
        float(math.log1p(signed_t)),
        float(math.log1p(unsigned_t)),
        float((signed_t + 1.0) / (unsigned_t + 1.0)),
        float(math.log1p(casts)),
        float(realloc_self),
        float(alloc_arith),
        float(free_no_null / (free_total + 1.0)),
        float((unsafe_str + raw_mem) / (bounded_str + 1.0)),
        float(ptr_ops / non_empty_lines),
        float(array_idx / (bounds_null + 1.0)),
        float(null_guards / (ptr_ops + 1.0)),
        float((null_guards + bounds_null) / (ifs + loops + 1.0)),
        float(sig_params),
        float(sig_ptr_params),
        float(math.log1p(distinct_idents)),
        float(math.log1p(total_calls)),
        float(math.log1p(hex_consts)),
        float(sig_ptr_params / max(sig_params, 1)),
        float(idents_total / max(distinct_idents, 1)),
        float(math.log1p(bound_cmps)),
        float((bound_cmps + 1.0) / (array_idx + 1.0)),
        float(math.log1p(ptr_incs)),
        float(math.log1p(early_guards)),
        float(early_guards / (total_calls + 1.0)),
        float(math.log1p(goto_err)),
        float(1.0 if (switches_hdr > 0 and has_default == 0) else 0.0),
        float(sizeof_call),
        float(abs(locks - unlocks)),
        float(tab_count / line_count),
    ]


class CSecurityStructuralExtractor(BaseEstimator, TransformerMixin):
    """62 domain-invariant C static-analysis, control-flow, memory-safety, and complexity features."""

    feature_names_ = STRUCTURAL_FEATURE_NAMES

    def fit(self, X, y=None):
        return self

    def transform(self, X):
        return np.asarray(
            [extract_c_security_features_single(code) for code in X],
            dtype=np.float32,
        )

    def get_feature_names_out(self, input_features=None):
        return np.asarray(STRUCTURAL_FEATURE_NAMES)
