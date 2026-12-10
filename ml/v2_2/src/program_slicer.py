"""Phase 2 Step 2: Localized Sink-Anchored Program Slicing for C/C++ Vulnerability Analysis.

Builds intra-procedural backward data- and control-dependency slices anchored at:
  1. String/memory copy sinks (strcpy, memcpy, strncpy, snprintf, etc.)
  2. Pointer dereferences (*p, p->field)
  3. Array indexing & bounds checks (arr[idx], idx < n vs idx <= n)
  4. Memory allocators / deallocators (malloc/calloc/realloc/free vs safe av_freep)
  5. Integer/size arithmetic feeding allocations, copies, or indices

Carefully recognizes common safe C/C++ macros (ARRAY_SIZE, FFMIN/MIN, TF_LITE_ENSURE*,
g_return_if_fail, BUG_ON, assert, sizeof) so safe guard macros are not treated as unsafe.
"""
from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
import tree_sitter_c as tsc
import tree_sitter_cpp as tscpp
from tree_sitter import Language, Node, Parser

_C_LANG = Language(tsc.language())
_CPP_LANG = Language(tscpp.language())

_PREPROC_ATTR_RE = re.compile(
    r"\b(?:av_cold|av_always_inline|av_unused|av_used|av_noinline|av_const|av_pure|av_flatten|G_GNUC_UNUSED|QEMU_PACKED|__always_inline|__inline__|INLINE)\b"
)
_CPP_HINTS = (
    "class ", "namespace ", "template<", "template <", "std::",
    "nullptr", "constexpr", "reinterpret_cast", "static_cast", "dynamic_cast",
    "try {", "catch (",
)

ALLOC_FUNCS = frozenset({
    "malloc", "calloc", "realloc", "alloca", "strdup", "strndup",
    "av_malloc", "av_mallocz", "av_calloc", "av_realloc", "av_realloc_array", "av_strdup",
    "g_malloc", "g_malloc0", "g_new", "g_new0", "g_realloc", "g_strdup",
    "qemu_malloc", "qemu_mallocz", "kmalloc", "kzalloc", "vzalloc", "vmalloc",
})
FREE_FUNCS = frozenset({"free", "av_free", "g_free", "qemu_free", "kfree", "vfree"})
SAFE_NULLIFYING_FREE_FUNCS = frozenset({"av_freep", "g_clear_pointer"})
MEM_COPY_FUNCS = frozenset({"memcpy", "memmove", "memset", "bcopy", "bzero", "copy_from_user", "copy_to_user"})
UNSAFE_STR_FUNCS = frozenset({"strcpy", "strcat", "sprintf", "vsprintf", "gets", "scanf", "sscanf", "fscanf", "system", "popen"})
BOUNDED_STR_FUNCS = frozenset({"strncpy", "strncat", "snprintf", "vsnprintf", "strlcpy", "strlcat", "fgets", "av_strlcpy", "av_strlcat", "pstrcpy", "pstrcat"})
ABORT_CALL_PREFIXES = (
    "abort", "exit", "_exit", "av_assert", "g_assert", "g_return_", "BUG",
    "panic", "assert", "TF_LITE_ENSURE", "DCHECK", "CHECK_", "EXPECT_",
)
SAFE_BOUNDS_MACROS = re.compile(
    r"\b(?:ARRAY_SIZE|FFMIN|FFMAX|MIN|MAX|min|max|clamp|sizeof|sizeof\s*\()\b"
)
TERMINATING_STMT_TYPES = frozenset({"return_statement", "goto_statement", "break_statement", "continue_statement", "throw_statement"})

SLICE_FEATURE_NAMES = [
    "parse_has_error",
    "parse_error_ratio",
    "used_cpp_parser",
    "slice_coverage_ratio",
    "sink_stmt_density",
    # Copy & string sinks
    "log_unsafe_str_sinks",
    "log_bounded_str_sinks",
    "log_copy_sinks_total",
    "log_copy_sinks_guarded",
    "log_copy_sinks_unguarded",
    "copy_sink_unguarded_ratio",
    # Pointer dereferences & null guards
    "log_ptr_deref_sinks",
    "log_ptr_derefs_guarded",
    "log_ptr_derefs_unguarded",
    "ptr_deref_unguarded_ratio",
    "log_deref_before_null_guard",
    "log_param_ptr_unguarded",
    # Array indexing & bounds
    "log_array_sinks",
    "log_array_guarded",
    "log_array_unguarded",
    "array_unguarded_ratio",
    "log_array_after_bounds_guard",
    "log_inclusive_bound_with_array",
    "strict_lt_to_le_ratio",
    # Memory allocation / deallocation & integer arithmetic
    "log_alloc_sinks",
    "log_alloc_arith_overflow_risk",
    "log_alloc_unchecked_deref_risk",
    "log_realloc_self_overwrite_risk",
    "log_raw_free_no_null",
    "log_safe_nullifying_free",
    "log_uaf_events",
    "log_double_free_events",
    # Control-flow & macro semantics
    "log_aborting_guards",
    "log_non_aborting_checks",
    "non_aborting_check_ratio",
    "log_safe_macro_guards",
    "log_unchecked_tainted_sink_chains",
    "cpp_safe_container_usage",
]


def _make_parsers():
    pc = Parser()
    pc.language = _C_LANG
    pcpp = Parser()
    pcpp.language = _CPP_LANG
    return pc, pcpp


_PC, _PCPP = _make_parsers()


def _node_text(node: Node | None, src: bytes) -> str:
    if node is None:
        return ""
    return src[node.start_byte:node.end_byte].decode("utf-8", errors="replace")


def _base_ident(node: Node | None, src: bytes) -> str | None:
    if node is None:
        return None
    t = node.type
    if t == "identifier":
        return _node_text(node, src)
    if t in ("field_identifier", "type_identifier"):
        return None
    if t == "field_expression":
        return _base_ident(node.child_by_field_name("argument"), src)
    if t in ("pointer_expression", "parenthesized_expression", "cast_expression"):
        for ch in node.named_children:
            res = _base_ident(ch, src)
            if res:
                return res
    if t == "subscript_expression":
        return _base_ident(node.child_by_field_name("argument"), src)
    if t in ("init_declarator", "pointer_declarator", "array_declarator"):
        return _base_ident(node.child_by_field_name("declarator") or (node.named_children[0] if node.named_children else None), src)
    return None


def _collect_idents(node: Node | None, src: bytes) -> set[str]:
    out: set[str] = set()
    if node is None:
        return out
    stack = [node]
    while stack:
        cur = stack.pop()
        if cur.type == "identifier":
            txt = _node_text(cur, src)
            if txt not in ("NULL", "nullptr", "true", "false", "sizeof"):
                out.add(txt)
        for ch in cur.children:
            stack.append(ch)
    return out


def _is_abort_call(fn_name: str) -> bool:
    return any(fn_name == p or fn_name.startswith(p) for p in ABORT_CALL_PREFIXES)


def _subtree_aborts(node: Node | None, src: bytes) -> bool:
    if node is None:
        return False
    stack = [node]
    while stack:
        cur = stack.pop()
        if cur.type in TERMINATING_STMT_TYPES:
            return True
        if cur.type == "call_expression":
            fn = _node_text(cur.child_by_field_name("function"), src)
            if _is_abort_call(fn):
                return True
        for ch in cur.children:
            stack.append(ch)
    return False


def _extract_guards(cond_node: Node | None, src: bytes) -> dict[str, set[str]]:
    null_t: set[str] = set()
    null_f: set[str] = set()
    bnd_t: set[str] = set()
    bnd_f: set[str] = set()
    strict_cmp = False
    inclusive_cmp = False
    if cond_node is None:
        return {"null_t": null_t, "null_f": null_f, "bnd_t": bnd_t, "bnd_f": bnd_f, "strict": strict_cmp, "incl": inclusive_cmp}

    def visit(n: Node, neg: bool):
        nonlocal strict_cmp, inclusive_cmp
        t = n.type
        if t == "parenthesized_expression" and n.named_children:
            visit(n.named_children[0], neg)
            return
        if t == "unary_expression":
            op = _node_text(n.child_by_field_name("operator"), src)
            arg = n.child_by_field_name("argument")
            if op == "!" and arg is not None:
                if arg.type == "identifier":
                    vid = _node_text(arg, src)
                    (null_f if not neg else null_t).add(vid)
                    return
                visit(arg, not neg)
                return
        if t == "identifier":
            vid = _node_text(n, src)
            (null_t if not neg else null_f).add(vid)
            return
        if t == "binary_expression":
            op = _node_text(n.child_by_field_name("operator"), src)
            lhs = n.child_by_field_name("left")
            rhs = n.child_by_field_name("right")
            if op == "&&":
                if not neg:
                    if lhs:
                        visit(lhs, False)
                    if rhs:
                        visit(rhs, False)
                return
            if op == "||":
                if neg:
                    if lhs:
                        visit(lhs, True)
                    if rhs:
                        visit(rhs, True)
                else:
                    if lhs:
                        li = _collect_idents(lhs, src)
                        null_f.update(li)
                        bnd_f.update(li)
                    if rhs:
                        ri = _collect_idents(rhs, src)
                        null_f.update(ri)
                        bnd_f.update(ri)
                return
            lt = _node_text(lhs, src)
            rt = _node_text(rhs, src)
            if op in ("==", "!="):
                target_var = _base_ident(lhs, src) if rt in ("NULL", "nullptr", "0") else (_base_ident(rhs, src) if lt in ("NULL", "nullptr", "0") else None)
                if target_var:
                    is_eq = (op == "==") ^ neg
                    (null_f if is_eq else null_t).add(target_var)
                return
            if op in ("<", ">", "<=", ">="):
                if op in ("<", ">"):
                    strict_cmp = True
                else:
                    inclusive_cmp = True
                ids = _collect_idents(lhs, src) | _collect_idents(rhs, src)
                (bnd_t if not neg else bnd_f).update(ids)
                return
        for ch in n.named_children:
            visit(ch, neg)

    visit(cond_node, False)
    return {
        "null_t": null_t, "null_f": null_f,
        "bnd_t": bnd_t, "bnd_f": bnd_f,
        "strict": strict_cmp, "incl": inclusive_cmp,
    }


def _parse(code: str) -> tuple[Any, bytes, bool]:
    cleaned = _PREPROC_ATTR_RE.sub("", str(code).replace("\r\n", "\n"))
    is_cpp = any(h in cleaned for h in _CPP_HINTS)
    src = cleaned.encode("utf-8", errors="replace")
    parser = _PCPP if is_cpp else _PC
    tree = parser.parse(src)
    if not is_cpp and tree.root_node.has_error:
        t_cpp = _PCPP.parse(src)
        err_c = sum(1 for _ in _iter_errors(tree.root_node))
        err_cpp = sum(1 for _ in _iter_errors(t_cpp.root_node))
        if err_cpp < err_c:
            return t_cpp, src, True
    return tree, src, is_cpp


def _iter_errors(root: Node):
    stack = [root]
    while stack:
        n = stack.pop()
        if n.type == "ERROR" or n.is_missing:
            yield n
        for ch in n.children:
            stack.append(ch)


def extract_sink_anchored_slice(code: str) -> dict[str, Any]:
    """Extract sink-anchored program slice, relational feature vector, and symbolic slice tokens."""
    tree, src, used_cpp = _parse(code)
    root = tree.root_node

    # Track total AST nodes & error nodes cleanly
    ast_nodes = 0
    error_nodes = 0
    st = [root]
    while st:
        n = st.pop()
        ast_nodes += 1
        if n.type == "ERROR" or n.is_missing:
            error_nodes += 1
        for ch in n.children:
            st.append(ch)

    # Parameter collection
    param_vars: set[str] = set()
    p_stack = [root]
    while p_stack:
        cur = p_stack.pop()
        if cur.type == "parameter_declaration":
            pid = _base_ident(cur.child_by_field_name("declarator"), src)
            if pid:
                param_vars.add(pid)
        for ch in cur.named_children:
            if cur.type in ("translation_unit", "function_definition", "function_declarator", "parameter_list"):
                p_stack.append(ch)

    # Sequential statement / CFG state for intra-procedural backward slicing
    aliases: dict[str, str] = {}
    tainted_vars: set[str] = set(param_vars)
    var_defs: dict[str, list[dict[str, Any]]] = {}  # var -> list of {idx, deps, text, has_arith}
    mem_state: dict[str, str] = {}
    alloc_vars_needing_null_check: set[str] = set()
    freed_without_null: set[str] = set()
    unguarded_deref_vars: set[str] = set()
    unguarded_array_vars: set[str] = set()

    # Counters (sink-anchored only)
    unsafe_str_sinks = 0
    bounded_str_sinks = 0
    copy_guarded = 0
    copy_unguarded = 0
    ptr_deref_guarded = 0
    ptr_deref_unguarded = 0
    deref_before_null = 0
    param_ptr_unguarded = 0
    array_guarded = 0
    array_unguarded = 0
    array_after_guard = 0
    incl_bound_with_array = 0
    strict_cmp_total = 0
    incl_cmp_total = 0
    alloc_sinks = 0
    alloc_arith_risk = 0
    alloc_unchecked_deref = 0
    realloc_self_overwrite = 0
    raw_free_no_null = 0
    safe_null_free = 0
    uaf_events = 0
    double_free_events = 0
    aborting_guards = 0
    non_aborting_checks = 0
    safe_macro_guards = 0
    unchecked_tainted_chains = 0
    cpp_safe_containers = 0

    all_stmts: list[dict[str, Any]] = []  # {idx, text, is_guard, is_sink, deps, slice_tags}
    slice_stmt_indices: set[int] = set()
    slice_tags: list[str] = []

    def resolve_alias(v: str | None) -> str | None:
        seen: set[str] = set()
        cur = v
        while cur and cur in aliases and cur not in seen:
            seen.add(cur)
            cur = aliases[cur]
        return cur

    def backward_slice_deps(seed_vars: set[str], max_depth: int = 4) -> tuple[set[int], bool]:
        """Trace variable def-use chains back up to max_depth and detect alloc arithmetic feeding seed."""
        visited_vars = set(seed_vars)
        frontier = set(seed_vars)
        kept_indices: set[int] = set()
        has_taint_or_arith = bool(seed_vars & tainted_vars)
        for _ in range(max_depth):
            if not frontier:
                break
            next_front: set[str] = set()
            for v in frontier:
                canon = resolve_alias(v) or v
                for rec in var_defs.get(canon, []):
                    kept_indices.add(rec["idx"])
                    if rec["has_arith"]:
                        has_taint_or_arith = True
                    for d in rec["deps"]:
                        dc = resolve_alias(d) or d
                        if dc in tainted_vars:
                            has_taint_or_arith = True
                        if dc not in visited_vars:
                            visited_vars.add(dc)
                            next_front.add(dc)
            frontier = next_front
        return kept_indices, has_taint_or_arith

    def register_def(lhs: str, rhs_node: Node | None, stmt_idx: int, txt: str):
        nonlocal realloc_self_overwrite
        if not lhs or rhs_node is None:
            return
        rhs_ids = _collect_idents(rhs_node, src)
        rhs_txt = _node_text(rhs_node, src)
        has_arith = any(op in rhs_txt for op in ("+", "*", "<<"))
        var_defs.setdefault(lhs, []).append({"idx": stmt_idx, "deps": rhs_ids, "text": txt, "has_arith": has_arith})
        rhs_base = _base_ident(rhs_node, src)
        if rhs_node.type == "identifier" and rhs_base:
            aliases[lhs] = resolve_alias(rhs_base) or rhs_base
        if rhs_ids & tainted_vars:
            tainted_vars.add(lhs)
        if lhs in mem_state and mem_state[lhs] == "FREED":
            mem_state[lhs] = "REASSIGNED"

    def scan_expr(expr_node: Node, null_g: set[str], bnd_g: set[str], stmt_idx: int, stmt_txt: str, guard_stmt_stack: list[int]):
        nonlocal unsafe_str_sinks, bounded_str_sinks, copy_guarded, copy_unguarded
        nonlocal ptr_deref_guarded, ptr_deref_unguarded, param_ptr_unguarded
        nonlocal array_guarded, array_unguarded, incl_bound_with_array
        nonlocal alloc_sinks, alloc_arith_risk, alloc_unchecked_deref, realloc_self_overwrite
        nonlocal raw_free_no_null, safe_null_free, uaf_events, double_free_events
        nonlocal safe_macro_guards, unchecked_tainted_chains, cpp_safe_containers

        found_sink = False
        sink_deps: set[str] = set()
        if SAFE_BOUNDS_MACROS.search(stmt_txt):
            safe_macro_guards += 1
        if used_cpp and any(tok in stmt_txt for tok in ("std::vector", "unique_ptr", "shared_ptr", ".at(", ".size()")):
            cpp_safe_containers += 1

        st_nodes = [expr_node]
        while st_nodes:
            n = st_nodes.pop()
            nt = n.type
            for ch in reversed(n.children):
                st_nodes.append(ch)

            # Safe address-of inside safe_nullifying free (av_freep(&p))
            if nt == "field_expression" and any(ch.type == "->" for ch in n.children):
                pvar = resolve_alias(_base_ident(n.child_by_field_name("argument"), src))
                if pvar:
                    found_sink = True
                    sink_deps.add(pvar)
                    if pvar in alloc_vars_needing_null_check and pvar not in null_g:
                        alloc_unchecked_deref += 1
                        slice_tags.append("SLICE_ALLOC_UNCHECKED_DEREF")
                    if mem_state.get(pvar) == "FREED":
                        uaf_events += 1
                        slice_tags.append("SLICE_UAF")
                    if pvar in null_g:
                        ptr_deref_guarded += 1
                        slice_tags.append("SLICE_PTR_GUARDED")
                    else:
                        ptr_deref_unguarded += 1
                        unguarded_deref_vars.add(pvar)
                        if pvar in param_vars:
                            param_ptr_unguarded += 1
                        slice_tags.append("SLICE_PTR_UNGUARDED")

            elif nt == "pointer_expression":
                op_n = n.child_by_field_name("operator")
                if op_n is not None and _node_text(op_n, src) == "*":
                    pvar = resolve_alias(_base_ident(n.child_by_field_name("argument"), src))
                    if pvar:
                        found_sink = True
                        sink_deps.add(pvar)
                        if pvar in alloc_vars_needing_null_check and pvar not in null_g:
                            alloc_unchecked_deref += 1
                        if mem_state.get(pvar) == "FREED":
                            uaf_events += 1
                            slice_tags.append("SLICE_UAF")
                        if pvar in null_g:
                            ptr_deref_guarded += 1
                            slice_tags.append("SLICE_PTR_GUARDED")
                        else:
                            ptr_deref_unguarded += 1
                            unguarded_deref_vars.add(pvar)
                            if pvar in param_vars:
                                param_ptr_unguarded += 1
                            slice_tags.append("SLICE_PTR_UNGUARDED")

            elif nt == "subscript_expression":
                arr_v = resolve_alias(_base_ident(n.child_by_field_name("argument"), src))
                idx_node = n.child_by_field_name("index")
                idx_ids = _collect_idents(idx_node, src)
                found_sink = True
                if arr_v:
                    sink_deps.add(arr_v)
                sink_deps.update(idx_ids)
                if mem_state.get(arr_v or "") == "FREED":
                    uaf_events += 1
                    slice_tags.append("SLICE_UAF")
                # Check if index is directly bounds-guarded OR bounded by SAFE_BOUNDS_MACROS / constant integer literal
                idx_txt = _node_text(idx_node, src).strip()
                is_const_idx = idx_txt.isdigit()
                if is_const_idx or (idx_ids and (idx_ids & bnd_g)):
                    array_guarded += 1
                    slice_tags.append("SLICE_IDX_GUARDED")
                    if incl_cmp_total > 0 and idx_ids & bnd_g:
                        incl_bound_with_array += 1
                        slice_tags.append("SLICE_IDX_BOUND_INCL")
                else:
                    array_unguarded += 1
                    unguarded_array_vars.update(idx_ids)
                    if idx_ids & tainted_vars:
                        unchecked_tainted_chains += 1
                    slice_tags.append("SLICE_IDX_UNGUARDED")

            elif nt == "call_expression":
                fn_name = _node_text(n.child_by_field_name("function"), src)
                args_n = n.child_by_field_name("arguments")
                arg_list = list(args_n.named_children) if args_n else []

                if _is_abort_call(fn_name):
                    safe_macro_guards += 1
                    continue

                if fn_name in UNSAFE_STR_FUNCS:
                    unsafe_str_sinks += 1
                    copy_unguarded += 1
                    found_sink = True
                    for a in arg_list:
                        sink_deps.update(_collect_idents(a, src))
                    if sink_deps & tainted_vars:
                        unchecked_tainted_chains += 1
                    slice_tags.append(f"SLICE_UNSAFE_STR_{fn_name}")

                elif fn_name in BOUNDED_STR_FUNCS or fn_name in MEM_COPY_FUNCS:
                    found_sink = True
                    for a in arg_list:
                        sink_deps.update(_collect_idents(a, src))
                    if fn_name in BOUNDED_STR_FUNCS:
                        bounded_str_sinks += 1
                    # Length / size argument index: 2 for memcpy/strncpy/memset/av_strlcpy, 1 for fgets/snprintf
                    len_node = arg_list[2] if (fn_name in MEM_COPY_FUNCS or fn_name in ("strncpy", "strncat", "strlcpy", "strlcat", "av_strlcpy", "av_strlcat")) and len(arg_list) >= 3 else (arg_list[1] if len(arg_list) >= 2 else None)
                    len_ids = _collect_idents(len_node, src) if len_node else set()
                    len_txt = _node_text(len_node, src) if len_node else ""
                    dst_id = resolve_alias(_base_ident(arg_list[0], src)) if arg_list else None
                    has_len_guard = ("sizeof" in len_txt) or len_txt.strip().isdigit() or bool(len_ids & bnd_g)
                    has_dst_guard = (dst_id is None) or (dst_id in null_g)
                    if has_len_guard and has_dst_guard:
                        copy_guarded += 1
                        slice_tags.append("SLICE_COPY_GUARDED")
                    else:
                        copy_unguarded += 1
                        if len_ids & tainted_vars:
                            unchecked_tainted_chains += 1
                        slice_tags.append("SLICE_COPY_UNGUARDED")

                elif fn_name in ALLOC_FUNCS:
                    alloc_sinks += 1
                    found_sink = True
                    for a in arg_list:
                        atxt = _node_text(a, src)
                        aids = _collect_idents(a, src)
                        sink_deps.update(aids)
                        _, arith_dep = backward_slice_deps(aids, max_depth=3)
                        if (any(op in atxt for op in ("+", "*", "<<")) or arith_dep) and not (aids & bnd_g):
                            alloc_arith_risk += 1
                            slice_tags.append("SLICE_ALLOC_ARITH_UNCHECKED")
                    # Check if assigned to a pointer needing null check
                    p = n.parent
                    if p and p.type in ("assignment_expression", "init_declarator"):
                        lhs = _base_ident(p.child_by_field_name("left") or p.child_by_field_name("declarator"), src)
                        if lhs:
                            mem_state[lhs] = "ALLOCATED"
                            alloc_vars_needing_null_check.add(lhs)
                            if fn_name in ("realloc", "av_realloc", "g_realloc") and arg_list and _base_ident(arg_list[0], src) == lhs:
                                realloc_self_overwrite += 1
                                slice_tags.append("SLICE_REALLOC_SELF")

                elif fn_name in SAFE_NULLIFYING_FREE_FUNCS:
                    if arg_list:
                        atxt = _node_text(arg_list[0], src)
                        tid = _base_ident(arg_list[0].named_children[0] if arg_list[0].type == "pointer_expression" else arg_list[0], src)
                        canon = resolve_alias(tid)
                        if canon and "&" in atxt:
                            safe_null_free += 1
                            mem_state[canon] = "NULLIFIED"
                            freed_without_null.discard(canon)
                            slice_tags.append("SLICE_SAFE_NULL_FREE")

                elif fn_name in FREE_FUNCS:
                    if arg_list:
                        found_sink = True
                        canon = resolve_alias(_base_ident(arg_list[0], src))
                        if canon:
                            sink_deps.add(canon)
                            if mem_state.get(canon) == "FREED":
                                double_free_events += 1
                                slice_tags.append("SLICE_DOUBLE_FREE")
                            else:
                                mem_state[canon] = "FREED"
                                freed_without_null.add(canon)
                                slice_tags.append("SLICE_RAW_FREE")

                else:
                    for a in arg_list:
                        if a.type == "identifier":
                            canon = resolve_alias(_node_text(a, src))
                            if canon and mem_state.get(canon) == "FREED":
                                found_sink = True
                                sink_deps.add(canon)
                                uaf_events += 1
                                slice_tags.append("SLICE_UAF_ARG")

        if found_sink:
            slice_stmt_indices.add(stmt_idx)
            dep_indices, _ = backward_slice_deps(sink_deps, max_depth=4)
            slice_stmt_indices.update(dep_indices)
            slice_stmt_indices.update(guard_stmt_stack)

    def walk_cfg(node: Node | None, null_g: set[str], bnd_g: set[str], guard_stmt_stack: list[int]) -> tuple[set[str], set[str]]:
        nonlocal aborting_guards, non_aborting_checks, deref_before_null, array_after_guard, strict_cmp_total, incl_cmp_total, safe_macro_guards

        if node is None:
            return null_g, bnd_g
        t = node.type

        if t in ("translation_unit", "function_definition", "compound_statement"):
            cn, cb = set(null_g), set(bnd_g)
            for ch in node.named_children:
                if ch.type in ("parameter_list", "function_declarator"):
                    continue
                cn, cb = walk_cfg(ch, cn, cb, guard_stmt_stack)
            return cn, cb

        if t == "if_statement":
            cond = node.child_by_field_name("condition")
            cons = node.child_by_field_name("consequence")
            alt = node.child_by_field_name("alternative")
            cond_txt = _node_text(cond, src)
            stmt_idx = len(all_stmts)
            all_stmts.append({"idx": stmt_idx, "text": f"if ({cond_txt})"})
            ginfo = _extract_guards(cond, src)
            if ginfo["strict"]:
                strict_cmp_total += 1
            if ginfo["incl"]:
                incl_cmp_total += 1
            if cond is not None:
                scan_expr(cond, null_g, bnd_g, stmt_idx, cond_txt, guard_stmt_stack)

            checked_null = ginfo["null_t"] | ginfo["null_f"]
            checked_bnd = ginfo["bnd_t"] | ginfo["bnd_f"]
            for v in checked_null:
                alloc_vars_needing_null_check.discard(v)
            if checked_null & unguarded_deref_vars:
                deref_before_null += len(checked_null & unguarded_deref_vars)
                slice_stmt_indices.add(stmt_idx)
                slice_tags.append("SLICE_DEREF_BEFORE_NULL")
            if checked_bnd & unguarded_array_vars:
                array_after_guard += len(checked_bnd & unguarded_array_vars)
                slice_stmt_indices.add(stmt_idx)
                slice_tags.append("SLICE_IDX_BEFORE_CHECK")

            cons_aborts = _subtree_aborts(cons, src)
            alt_inner = alt.named_children[0] if (alt is not None and alt.type == "else_clause" and alt.named_children) else alt
            alt_aborts = _subtree_aborts(alt_inner, src) if alt_inner is not None else False
            next_gstack = guard_stmt_stack + [stmt_idx]

            if cons_aborts and not alt_aborts:
                aborting_guards += 1
                slice_stmt_indices.add(stmt_idx)
                slice_tags.append("GUARD_ABORT")
                walk_cfg(cons, null_g | ginfo["null_t"], bnd_g | ginfo["bnd_t"], next_gstack)
                if alt_inner is not None:
                    walk_cfg(alt_inner, null_g | ginfo["null_f"], bnd_g | ginfo["bnd_f"], next_gstack)
                return null_g | ginfo["null_f"], bnd_g | ginfo["bnd_f"]
            if alt_aborts and not cons_aborts:
                aborting_guards += 1
                slice_stmt_indices.add(stmt_idx)
                slice_tags.append("GUARD_ABORT")
                walk_cfg(cons, null_g | ginfo["null_t"], bnd_g | ginfo["bnd_t"], next_gstack)
                walk_cfg(alt_inner, null_g | ginfo["null_f"], bnd_g | ginfo["bnd_f"], next_gstack)
                return null_g | ginfo["null_t"], bnd_g | ginfo["bnd_t"]

            if checked_null or checked_bnd:
                non_aborting_checks += 1
                slice_stmt_indices.add(stmt_idx)
                slice_tags.append("GUARD_NON_ABORT")
            cn, cb = walk_cfg(cons, null_g | ginfo["null_t"], bnd_g | ginfo["bnd_t"], next_gstack)
            if alt_inner is not None:
                an, ab = walk_cfg(alt_inner, null_g | ginfo["null_f"], bnd_g | ginfo["bnd_f"], next_gstack)
                return (cn & an), (cb & ab)
            return null_g, bnd_g

        if t in ("for_statement", "while_statement", "do_statement", "for_range_loop"):
            cond = node.child_by_field_name("condition")
            body = node.child_by_field_name("body")
            cond_txt = _node_text(cond, src)
            stmt_idx = len(all_stmts)
            all_stmts.append({"idx": stmt_idx, "text": f"{t.split('_')[0]} ({cond_txt})"})
            ginfo = _extract_guards(cond, src)
            if ginfo["strict"]:
                strict_cmp_total += 1
            if ginfo["incl"]:
                incl_cmp_total += 1
            if cond is not None:
                scan_expr(cond, null_g, bnd_g, stmt_idx, cond_txt, guard_stmt_stack)
            walk_cfg(body, null_g | ginfo["null_t"], bnd_g | ginfo["bnd_t"], guard_stmt_stack + [stmt_idx])
            return null_g, bnd_g

        if t == "declaration":
            stmt_txt = _node_text(node, src).strip()
            stmt_idx = len(all_stmts)
            all_stmts.append({"idx": stmt_idx, "text": stmt_txt})
            for ch in node.named_children:
                if ch.type == "init_declarator":
                    lhs = _base_ident(ch.child_by_field_name("declarator"), src)
                    val = ch.child_by_field_name("value")
                    if val is not None:
                        scan_expr(val, null_g, bnd_g, stmt_idx, stmt_txt, guard_stmt_stack)
                        if lhs:
                            register_def(lhs, val, stmt_idx, stmt_txt)
            return null_g, bnd_g

        if t == "expression_statement":
            stmt_txt = _node_text(node, src).strip()
            stmt_idx = len(all_stmts)
            all_stmts.append({"idx": stmt_idx, "text": stmt_txt})
            scan_expr(node, null_g, bnd_g, stmt_idx, stmt_txt, guard_stmt_stack)
            # Record assignments & NULL resets
            assign_stack = [node]
            while assign_stack:
                cur = assign_stack.pop()
                if cur.type == "assignment_expression":
                    lhs = _base_ident(cur.child_by_field_name("left"), src)
                    rhs = cur.child_by_field_name("right")
                    if lhs and rhs is not None:
                        rtxt = _node_text(rhs, src).strip()
                        if rtxt in ("NULL", "nullptr", "0"):
                            canon = resolve_alias(lhs) or lhs
                            mem_state[canon] = "NULLIFIED"
                            freed_without_null.discard(canon)
                        else:
                            register_def(lhs, rhs, stmt_idx, stmt_txt)
                for ch in cur.named_children:
                    assign_stack.append(ch)
            return null_g, bnd_g

        if t == "call_expression":
            txt = _node_text(node, src)
            stmt_idx = len(all_stmts)
            all_stmts.append({"idx": stmt_idx, "text": txt})
            scan_expr(node, null_g, bnd_g, stmt_idx, txt, guard_stmt_stack)
            return null_g, bnd_g

        if t in ("switch_statement", "case_statement", "labeled_statement", "else_clause"):
            cn, cb = set(null_g), set(bnd_g)
            for ch in node.named_children:
                cn, cb = walk_cfg(ch, cn, cb, guard_stmt_stack)
            return cn, cb

        return null_g, bnd_g

    walk_cfg(root, set(), set(), [])
    raw_free_no_null = len(freed_without_null)

    # Assemble localized slice text (ordered by original statement index!)
    sorted_idx = sorted(slice_stmt_indices)
    slice_lines = [all_stmts[i]["text"] for i in sorted_idx if i < len(all_stmts)]
    slice_code_only = "\n".join(slice_lines)
    n_stmts_total = max(len(all_stmts), 1)
    slice_cov = float(len(slice_stmt_indices) / n_stmts_total)

    copy_tot = copy_guarded + copy_unguarded
    ptr_tot = ptr_deref_guarded + ptr_deref_unguarded
    arr_tot = array_guarded + array_unguarded
    guard_tot = aborting_guards + non_aborting_checks
    cmp_tot = strict_cmp_total + incl_cmp_total

    vec = [
        1.0 if error_nodes > 0 else 0.0,
        float(error_nodes / max(ast_nodes, 1)),
        1.0 if used_cpp else 0.0,
        slice_cov,
        float((copy_tot + arr_tot + alloc_sinks) / n_stmts_total),
        math.log1p(unsafe_str_sinks),
        math.log1p(bounded_str_sinks),
        math.log1p(copy_tot),
        math.log1p(copy_guarded),
        math.log1p(copy_unguarded),
        float(copy_unguarded / copy_tot) if copy_tot > 0 else 0.0,
        math.log1p(ptr_tot),
        math.log1p(ptr_deref_guarded),
        math.log1p(ptr_deref_unguarded),
        float(ptr_deref_unguarded / ptr_tot) if ptr_tot > 0 else 0.0,
        math.log1p(deref_before_null),
        math.log1p(param_ptr_unguarded),
        math.log1p(arr_tot),
        math.log1p(array_guarded),
        math.log1p(array_unguarded),
        float(array_unguarded / arr_tot) if arr_tot > 0 else 0.0,
        math.log1p(array_after_guard),
        math.log1p(incl_bound_with_array),
        float(strict_cmp_total / cmp_tot) if cmp_tot > 0 else 0.0,
        math.log1p(alloc_sinks),
        math.log1p(alloc_arith_risk),
        math.log1p(alloc_unchecked_deref),
        math.log1p(realloc_self_overwrite),
        math.log1p(raw_free_no_null),
        math.log1p(safe_null_free),
        math.log1p(uaf_events),
        math.log1p(double_free_events),
        math.log1p(aborting_guards),
        math.log1p(non_aborting_checks),
        float(non_aborting_checks / guard_tot) if guard_tot > 0 else 0.0,
        math.log1p(safe_macro_guards),
        math.log1p(unchecked_tainted_chains),
        math.log1p(cpp_safe_containers),
    ]

    return {
        "features": np.asarray(vec, dtype=np.float32),
        "slice_text": slice_code_only,
        "slice_tags": " ".join(slice_tags),
        "diag": {
            "language": "C++" if used_cpp else "C",
            "parse_has_error": error_nodes > 0,
            "error_nodes": error_nodes,
            "total_stmts": len(all_stmts),
            "slice_stmts": len(sorted_idx),
            "copy_unguarded": copy_unguarded,
            "copy_guarded": copy_guarded,
            "ptr_deref_unguarded": ptr_deref_unguarded,
            "array_unguarded": array_unguarded,
            "deref_before_null": deref_before_null,
            "array_after_guard": array_after_guard,
            "alloc_arith_risk": alloc_arith_risk,
            "uaf_events": uaf_events,
            "double_free_events": double_free_events,
            "safe_null_free": safe_null_free,
            "non_aborting_checks": non_aborting_checks,
            "aborting_guards": aborting_guards,
            "safe_macro_guards": safe_macro_guards,
        },
    }
