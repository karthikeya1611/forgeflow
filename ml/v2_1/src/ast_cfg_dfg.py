"""Phase 2-5: Real Tree-sitter C/C++ AST, Intra-Procedural CFG, and Def-Use Data-Flow Analyzer.

Extracts:
  - Phase 2: Formatting-independent Tree-sitter C/C++ AST node & density features + parse health
  - Phase 3: Intra-procedural CFG check-before-use dominance (aborting vs non-aborting guards,
             deref-before-null, index-before-bounds, protected-branch vs bypassed-branch access)
  - Phase 4: Intra-procedural def-use tracking (param taint, pointer aliases, alloc size arith,
             bounds-to-sink propagation, UAF/double-free state machine, safe av_freep(&p) rules)
  - Phase 5: Guard-to-sink & boundary-operator (< vs <=) AST structural token streams
"""

from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
import tree_sitter_c as tsc
import tree_sitter_cpp as tscpp
from sklearn.base import BaseEstimator, TransformerMixin
from tree_sitter import Language, Node, Parser

_C_LANG = Language(tsc.language())
_CPP_LANG = Language(tscpp.language())

ALLOC_FUNCS = frozenset({
    "malloc", "calloc", "realloc", "alloca", "strdup", "strndup",
    "av_malloc", "av_mallocz", "av_calloc", "av_realloc", "av_realloc_array", "av_strdup",
    "g_malloc", "g_malloc0", "g_new", "g_new0", "g_realloc", "g_strdup",
    "qemu_malloc", "qemu_mallocz", "kmalloc", "kzalloc", "vzalloc", "vmalloc",
})
REALLOC_FUNCS = frozenset({"realloc", "av_realloc", "g_realloc"})
FREE_FUNCS = frozenset({"free", "av_free", "g_free", "qemu_free", "kfree", "vfree"})
# Documented project-specific nullifying deallocators (Phase 4.3): require &ptr or **ptr semantics
SAFE_NULLIFYING_FREE_FUNCS = frozenset({"av_freep", "g_clear_pointer"})
RAW_MEM_COPY_FUNCS = frozenset({"memcpy", "memmove", "memset", "bcopy", "bzero", "copy_from_user", "copy_to_user"})
UNSAFE_STR_FUNCS = frozenset({"strcpy", "strcat", "sprintf", "vsprintf", "gets", "scanf", "sscanf", "fscanf", "system", "popen"})
BOUNDED_STR_FUNCS = frozenset({"strncpy", "strncat", "snprintf", "vsnprintf", "strlcpy", "strlcat", "fgets", "av_strlcpy", "av_strlcat", "pstrcpy", "pstrcat"})
ABORT_CALL_FUNCS = frozenset({"abort", "exit", "_exit", "av_assert0", "g_assert_not_reached", "BUG", "panic"})
CPP_HINTS = ("class ", "namespace ", "template<", "template <", "std::", "nullptr", "constexpr", "reinterpret_cast", "static_cast", "dynamic_cast", "try {", "catch (")
COMPILER_ATTR_QUALIFIERS_RE = re.compile(
    r"\b(?:av_cold|av_always_inline|av_unused|av_used|av_noinline|av_const|av_pure|av_flatten|G_GNUC_UNUSED|QEMU_PACKED|__always_inline|__inline__)\b"
)

AST_CFG_DFG_FEATURE_NAMES = [
    # Phase 2: Parse health & AST structural counts (formatting-independent)
    "parse_has_error",
    "parse_error_node_count",
    "parse_error_ratio",
    "used_cpp_parser",
    "log_ast_nodes",
    "ast_max_depth",
    "log_stmt_count",
    "log_expr_count",
    "log_var_decl_count",
    "log_ptr_decl_count",
    "log_param_count",
    "log_ptr_param_count",
    "log_array_access_count",
    "log_assign_count",
    "log_cmp_count",
    "log_if_count",
    "log_loop_count",
    "ast_max_loop_depth",
    "log_switch_count",
    "switch_missing_default",
    "log_call_count",
    "log_return_count",
    "log_neg_or_null_return_count",
    "log_goto_count",
    "log_cast_count",
    "log_arith_expr_count",
    "log_ptr_deref_count",
    "log_alloc_count",
    "log_free_count",
    "log_safe_nullifying_free_count",
    "log_mem_op_count",
    "log_unsafe_api_count",
    "log_bounded_api_count",
    # Normalized formatting-independent densities (Phase 2.2)
    "ptr_ops_per_stmt",
    "array_access_per_stmt",
    "branches_per_stmt",
    "mem_ops_per_stmt",
    "arith_per_expr",
    "calls_per_stmt",
    "vars_per_stmt",
    # Phase 3: Intra-procedural CFG & Check-Before-Use Analysis
    "log_aborting_guards",
    "log_non_aborting_checks",
    "aborting_guard_ratio",
    "log_guarded_ptr_derefs",
    "log_unguarded_ptr_derefs",
    "unguarded_deref_ratio",
    "log_deref_before_null_check",
    "log_guarded_array_access",
    "log_unguarded_array_access",
    "unguarded_array_ratio",
    "log_bounds_check_after_array_access",
    "log_access_inside_protected_branch",
    "log_check_bypassed_or_unprotected",
    # Phase 4: Def-Use Data Flow & Memory Safety
    "log_param_tainted_derefs",
    "log_param_tainted_array_access",
    "log_guarded_copy_sink",
    "log_unguarded_copy_sink",
    "log_alloc_arith_overflow_risk",
    "log_realloc_self_overwrite_risk",
    "log_use_after_free_risk",
    "log_double_free_risk",
    "log_unpaired_raw_free_no_null",
    "log_pointer_alias_count",
    # Phase 5: Boundary Operators (< vs <=) & Fine-Grained Diff Signals
    "log_strict_lt_gt_cmps",
    "log_inclusive_le_ge_cmps",
    "inclusive_to_total_cmp_ratio",
    "log_off_by_one_loop_or_bound_risk",
]


def _make_parsers():
    p_c = Parser(_C_LANG)
    p_cpp = Parser(_CPP_LANG)
    return p_c, p_cpp


_PARSERS = None


def get_parsers():
    global _PARSERS
    if _PARSERS is None:
        _PARSERS = _make_parsers()
    return _PARSERS


def parse_c_or_cpp(code: str, prefer_cpp: bool | None = None) -> tuple[Any, bytes, bool]:
    """Parse C/C++ with Tree-sitter; strip only zero-semantics compiler hint qualifiers."""
    p_c, p_cpp = get_parsers()
    cleaned_code = COMPILER_ATTR_QUALIFIERS_RE.sub(" ", str(code))
    b = cleaned_code.encode("utf-8", errors="replace")

    if prefer_cpp is None:
        prefer_cpp = any(h in cleaned_code for h in CPP_HINTS)

    primary = p_cpp if prefer_cpp else p_c
    tree = primary.parse(b)
    if not tree.root_node.has_error:
        return tree, b, bool(prefer_cpp)

    # Try alternate parser when primary hits errors (e.g., C++ constructs in C or C keywords in C++)
    alt = p_c if prefer_cpp else p_cpp
    alt_tree = alt.parse(b)

    def count_errors(root: Node) -> int:
        cnt = 0
        stack = [root]
        while stack:
            n = stack.pop()
            if n.type == "ERROR" or n.is_missing:
                cnt += 1
            stack.extend(n.children)
        return cnt

    e1 = count_errors(tree.root_node)
    e2 = count_errors(alt_tree.root_node)
    if e2 < e1:
        return alt_tree, b, (not bool(prefer_cpp))
    return tree, b, bool(prefer_cpp)


def _node_text(node: Node, src: bytes) -> str:
    return src[node.start_byte : node.end_byte].decode("utf-8", errors="replace")


def _base_ident(node: Node | None, src: bytes) -> str | None:
    if node is None:
        return None
    t = node.type
    if t == "identifier":
        return _node_text(node, src)
    if t == "parenthesized_expression":
        for ch in node.named_children:
            return _base_ident(ch, src)
    if t == "field_expression":
        arg = node.child_by_field_name("argument")
        return _base_ident(arg, src)
    if t == "pointer_expression":
        arg = node.child_by_field_name("argument")
        return _base_ident(arg, src)
    if t == "subscript_expression":
        arg = node.child_by_field_name("argument")
        return _base_ident(arg, src)
    if t in ("pointer_declarator", "array_declarator", "function_declarator", "reference_declarator"):
        decl = node.child_by_field_name("declarator")
        if decl is not None:
            return _base_ident(decl, src)
        for ch in node.named_children:
            res = _base_ident(ch, src)
            if res:
                return res
    if t == "cast_expression":
        val = node.child_by_field_name("value")
        return _base_ident(val, src)
    return None


def _collect_idents(node: Node | None, src: bytes) -> set[str]:
    out: set[str] = set()
    if node is None:
        return out
    stack = [node]
    while stack:
        n = stack.pop()
        if n.type == "identifier":
            out.add(_node_text(n, src))
        elif n.type == "field_expression":
            arg = n.child_by_field_name("argument")
            if arg is not None:
                stack.append(arg)
            continue
        elif n.type == "call_expression":
            args = n.child_by_field_name("arguments")
            if args is not None:
                stack.append(args)
            continue
        stack.extend(n.children)
    return out


def _subtree_terminates(node: Node | None, src: bytes) -> bool:
    """Return True if control-flow through AST node unconditionally exits/jumps away."""
    if node is None:
        return False
    t = node.type
    if t in ("return_statement", "goto_statement", "break_statement", "continue_statement", "throw_statement"):
        return True
    if t == "expression_statement":
        for ch in node.named_children:
            if ch.type == "call_expression":
                fn = ch.child_by_field_name("function")
                if fn is not None and _node_text(fn, src) in ABORT_CALL_FUNCS:
                    return True
        return False
    if t == "compound_statement":
        for ch in node.named_children:
            if _subtree_terminates(ch, src):
                return True
        return False
    if t == "if_statement":
        cons = node.child_by_field_name("consequence")
        alt = node.child_by_field_name("alternative")
        if alt is not None:
            # Handle else_clause wrapper
            alt_inner = alt.named_children[0] if (alt.type == "else_clause" and alt.named_children) else alt
            return _subtree_terminates(cons, src) and _subtree_terminates(alt_inner, src)
        return False
    return False


def _extract_condition_guards(cond_node: Node | None, src: bytes) -> dict[str, Any]:
    """Parse condition AST subtree for null checks and upper/lower bounds checks."""
    null_checked_on_true: set[str] = set()
    null_checked_on_false: set[str] = set()
    bounds_guarded_on_true: set[str] = set()
    bounds_guarded_on_false: set[str] = set()
    has_bounds_cmp = False
    strict_cmps = 0
    inclusive_cmps = 0

    if cond_node is None:
        return {
            "null_true": null_checked_on_true,
            "null_false": null_checked_on_false,
            "bounds_true": bounds_guarded_on_true,
            "bounds_false": bounds_guarded_on_false,
            "has_bounds_cmp": False,
            "strict_cmps": 0,
            "inclusive_cmps": 0,
        }

    def inspect(node: Node, negated: bool = False):
        nonlocal has_bounds_cmp, strict_cmps, inclusive_cmps
        t = node.type
        if t in ("parenthesized_expression", "condition_clause"):
            for ch in node.named_children:
                inspect(ch, negated)
            return
        if t == "unary_expression":
            op_node = node.child_by_field_name("operator")
            arg = node.child_by_field_name("argument")
            if op_node is not None and _node_text(op_node, src) == "!" and arg is not None:
                base = _base_ident(arg, src)
                if base and arg.type in ("identifier", "field_expression", "parenthesized_expression"):
                    # if (!ptr) -> when true, ptr IS null; when false, ptr is non-null!
                    if negated:
                        null_checked_on_true.add(base)
                    else:
                        null_checked_on_false.add(base)
                inspect(arg, not negated)
            return
        if t == "identifier":
            # if (ptr) -> when true, ptr is non-null
            name = _node_text(node, src)
            if name not in ("true", "false", "NULL", "nullptr"):
                if negated:
                    null_checked_on_false.add(name)
                else:
                    null_checked_on_true.add(name)
            return
        if t == "binary_expression":
            op_node = node.child_by_field_name("operator")
            left = node.child_by_field_name("left")
            right = node.child_by_field_name("right")
            op = _node_text(op_node, src) if op_node else ""

            if op in ("&&", "||"):
                if left:
                    inspect(left, negated)
                if right:
                    inspect(right, negated)
                return

            if op in ("==", "!="):
                ltxt = _node_text(left, src) if left else ""
                rtxt = _node_text(right, src) if right else ""
                lbase = _base_ident(left, src)
                rbase = _base_ident(right, src)
                is_null_rhs = rtxt in ("NULL", "nullptr", "0")
                is_null_lhs = ltxt in ("NULL", "nullptr", "0")
                target_var = lbase if is_null_rhs else (rbase if is_null_lhs else None)
                if target_var:
                    is_eq = (op == "==") ^ negated
                    if is_eq:
                        # if (p == NULL) -> non-null in false branch
                        null_checked_on_false.add(target_var)
                    else:
                        # if (p != NULL) -> non-null in true branch
                        null_checked_on_true.add(target_var)
                elif lbase or rbase:
                    # Also could be sentinel/zero bounds check
                    if lbase:
                        bounds_guarded_on_true.add(lbase)
                        bounds_guarded_on_false.add(lbase)
                return

            if op in ("<", ">", "<=", ">="):
                has_bounds_cmp = True
                if op in ("<", ">"):
                    strict_cmps += 1
                else:
                    inclusive_cmps += 1
                l_ids = _collect_idents(left, src)
                r_ids = _collect_idents(right, src)
                # Pattern heuristic: if condition checks (x < 0 || x >= max), true=invalid -> false=guarded;
                # if (x >= 0 && x < max), true=guarded -> false=invalid.
                # Mark involved variables conservatively by polarity:
                for vid in (l_ids | r_ids):
                    if op in ("<", "<=") and not negated:
                        # e.g., x < max -> valid on true; or x < 0 -> valid on false
                        rtxt = _node_text(right, src) if right else ""
                        if rtxt in ("0", "1"):
                            bounds_guarded_on_false.add(vid)
                        else:
                            bounds_guarded_on_true.add(vid)
                    elif op in (">", ">=") and not negated:
                        ltxt = _node_text(left, src) if left else ""
                        rtxt = _node_text(right, src) if right else ""
                        if rtxt in ("0", "-1"):
                            bounds_guarded_on_true.add(vid)
                        else:
                            bounds_guarded_on_false.add(vid)
                    else:
                        bounds_guarded_on_true.add(vid)
                        bounds_guarded_on_false.add(vid)
                return

    inspect(cond_node, False)
    return {
        "null_true": null_checked_on_true,
        "null_false": null_checked_on_false,
        "bounds_true": bounds_guarded_on_true,
        "bounds_false": bounds_guarded_on_false,
        "has_bounds_cmp": has_bounds_cmp,
        "strict_cmps": strict_cmps,
        "inclusive_cmps": inclusive_cmps,
    }


def analyze_function_ast_cfg_dfg(code: str, prefer_cpp: bool | None = None) -> tuple[list[float], dict[str, Any], list[str]]:
    """Run Tree-sitter AST + intra-procedural CFG + Def-Use analysis on a single C/C++ function."""
    tree, src, used_cpp = parse_c_or_cpp(code, prefer_cpp=prefer_cpp)
    root = tree.root_node

    # === Pass 1: AST structural counts + loop depth + AST syntax path tokens ===
    ast_nodes = 0
    error_nodes = 0
    max_depth = 0
    stmt_count = 0
    expr_count = 0
    var_decl_count = 0
    ptr_decl_count = 0
    param_count = 0
    ptr_param_count = 0
    param_vars: set[str] = set()
    array_access_count = 0
    assign_count = 0
    cmp_count = 0
    strict_lt_gt = 0
    inclusive_le_ge = 0
    if_count = 0
    loop_count = 0
    max_loop_depth = 0
    switch_count = 0
    switch_missing_default = 0
    call_count = 0
    return_count = 0
    neg_return_count = 0
    goto_count = 0
    cast_count = 0
    arith_count = 0
    ptr_deref_count = 0
    alloc_count = 0
    free_count = 0
    safe_null_free_count = 0
    mem_op_count = 0
    unsafe_api_count = 0
    bounded_api_count = 0
    off_by_one_risk = 0
    ast_tokens: list[str] = []

    STMT_TYPES = frozenset({
        "expression_statement", "declaration", "if_statement", "for_statement",
        "while_statement", "do_statement", "switch_statement", "case_statement",
        "return_statement", "goto_statement", "break_statement", "continue_statement",
        "for_range_loop",
    })
    LOOP_TYPES = frozenset({"for_statement", "while_statement", "do_statement", "for_range_loop"})

    def walk_ast(node: Node, depth: int, loop_d: int):
        nonlocal ast_nodes, error_nodes, max_depth, stmt_count, expr_count, var_decl_count
        nonlocal ptr_decl_count, param_count, ptr_param_count, array_access_count, assign_count
        nonlocal cmp_count, strict_lt_gt, inclusive_le_ge, if_count, loop_count, max_loop_depth
        nonlocal switch_count, switch_missing_default, call_count, return_count, neg_return_count
        nonlocal goto_count, cast_count, arith_count, ptr_deref_count, alloc_count, free_count
        nonlocal safe_null_free_count, mem_op_count, unsafe_api_count, bounded_api_count, off_by_one_risk

        ast_nodes += 1
        if depth > max_depth:
            max_depth = depth
        t = node.type
        if t == "ERROR" or node.is_missing:
            error_nodes += 1

        next_loop_d = loop_d
        if t in STMT_TYPES:
            stmt_count += 1
        if t.endswith("_expression"):
            expr_count += 1

        if t == "parameter_declaration":
            param_count += 1
            txt = _node_text(node, src)
            if "*" in txt or "[]" in txt:
                ptr_param_count += 1
            decl = node.child_by_field_name("declarator")
            pid = _base_ident(decl, src)
            if pid:
                param_vars.add(pid)
        elif t == "declaration":
            var_decl_count += 1
        elif t == "pointer_declarator":
            ptr_decl_count += 1
        elif t == "subscript_expression":
            array_access_count += 1
            ast_tokens.append("AST_SUBSCRIPT")
        elif t in ("assignment_expression", "update_expression"):
            assign_count += 1
        elif t == "if_statement":
            if_count += 1
            cons = node.child_by_field_name("consequence")
            ast_tokens.append("AST_IF_EXIT" if _subtree_terminates(cons, src) else "AST_IF_FALLTHROUGH")
        elif t in LOOP_TYPES:
            loop_count += 1
            next_loop_d = loop_d + 1
            if next_loop_d > max_loop_depth:
                max_loop_depth = next_loop_d
            cond = node.child_by_field_name("condition")
            if cond is not None and ("<=" in _node_text(cond, src) or ">=" in _node_text(cond, src)):
                off_by_one_risk += 1
            ast_tokens.append("AST_LOOP")
        elif t == "switch_statement":
            switch_count += 1
            body = node.child_by_field_name("body")
            if body is not None and "default:" not in _node_text(body, src):
                switch_missing_default += 1
            ast_tokens.append("AST_SWITCH")
        elif t == "return_statement":
            return_count += 1
            rtxt = _node_text(node, src)
            if "-" in rtxt or "NULL" in rtxt or "nullptr" in rtxt or "false" in rtxt or "EINVAL" in rtxt or "ENOMEM" in rtxt:
                neg_return_count += 1
                ast_tokens.append("AST_ERR_RETURN")
            else:
                ast_tokens.append("AST_RETURN")
        elif t == "goto_statement":
            goto_count += 1
            ast_tokens.append("AST_GOTO")
        elif t == "cast_expression":
            cast_count += 1
        elif t == "field_expression":
            # Check operator '->' vs '.'
            for ch in node.children:
                if ch.type == "->":
                    ptr_deref_count += 1
                    break
        elif t == "pointer_expression":
            op = node.child_by_field_name("operator")
            if op is not None and _node_text(op, src) == "*":
                ptr_deref_count += 1
        elif t == "binary_expression":
            op_node = node.child_by_field_name("operator")
            op = _node_text(op_node, src) if op_node else ""
            if op in ("<", ">", "<=", ">=", "==", "!="):
                cmp_count += 1
                if op in ("<", ">"):
                    strict_lt_gt += 1
                    ast_tokens.append(f"CMP_{op}")
                elif op in ("<=", ">="):
                    inclusive_le_ge += 1
                    ast_tokens.append(f"CMP_{op}")
            elif op in ("+", "-", "*", "/", "%", "<<", ">>"):
                arith_count += 1
        elif t == "call_expression":
            call_count += 1
            fn = node.child_by_field_name("function")
            fn_name = _node_text(fn, src) if fn else ""
            if fn_name in ALLOC_FUNCS:
                alloc_count += 1
                ast_tokens.append(f"CALL_{fn_name}")
            elif fn_name in SAFE_NULLIFYING_FREE_FUNCS:
                # Verify &ptr argument style for av_freep(&p)
                args_n = node.child_by_field_name("arguments")
                atxt = _node_text(args_n, src) if args_n else ""
                if "&" in atxt or "*" not in atxt:
                    safe_null_free_count += 1
                    ast_tokens.append("CALL_SAFE_NULLIFY_FREE")
                else:
                    free_count += 1
            elif fn_name in FREE_FUNCS:
                free_count += 1
                ast_tokens.append(f"CALL_{fn_name}")
            elif fn_name in RAW_MEM_COPY_FUNCS:
                mem_op_count += 1
                ast_tokens.append(f"CALL_{fn_name}")
            elif fn_name in UNSAFE_STR_FUNCS:
                unsafe_api_count += 1
                ast_tokens.append(f"CALL_UNSAFE_{fn_name}")
            elif fn_name in BOUNDED_STR_FUNCS:
                bounded_api_count += 1
                ast_tokens.append(f"CALL_BOUNDED_{fn_name}")

        for ch in node.children:
            walk_ast(ch, depth + 1, next_loop_d)

    walk_ast(root, 0, 0)

    # === Pass 2: Intra-Procedural CFG + Def-Use Flow Simulation ===
    # Maintain dominating guards + alias map + taint set + memory lifetime states
    aliases: dict[str, str] = {}
    tainted_vars: set[str] = set(param_vars)
    mem_state: dict[str, str] = {}  # canonical_var -> ALLOCATED | FREED | NULLIFIED
    alloc_size_arith_vars: set[str] = set()
    pointer_alias_count = 0

    def resolve_alias(v: str | None) -> str | None:
        if not v:
            return None
        seen = set()
        cur = v
        while cur in aliases and cur not in seen:
            seen.add(cur)
            cur = aliases[cur]
        return cur

    # Counters for Phases 3 & 4
    aborting_guards = 0
    non_aborting_checks = 0
    guarded_ptr_derefs = 0
    unguarded_ptr_derefs = 0
    deref_before_null_check = 0
    unguarded_deref_vars: set[str] = set()
    guarded_array_access = 0
    unguarded_array_access = 0
    bounds_check_after_array = 0
    unguarded_array_idx_vars: set[str] = set()
    access_inside_protected_branch = 0
    check_bypassed_or_unprotected = 0
    param_tainted_derefs = 0
    param_tainted_array = 0
    guarded_copy_sink = 0
    unguarded_copy_sink = 0
    alloc_arith_overflow_risk = 0
    realloc_self_overwrite_risk = 0
    use_after_free_risk = 0
    double_free_risk = 0
    unpaired_raw_free_no_null = 0
    freed_without_null_vars: set[str] = set()

    def scan_expr_sinks(expr_node: Node, null_g: set[str], bound_g: set[str], in_protected: bool):
        nonlocal guarded_ptr_derefs, unguarded_ptr_derefs, guarded_array_access, unguarded_array_access
        nonlocal access_inside_protected_branch, param_tainted_derefs, param_tainted_array
        nonlocal guarded_copy_sink, unguarded_copy_sink, alloc_arith_overflow_risk, realloc_self_overwrite_risk
        nonlocal use_after_free_risk, double_free_risk, pointer_alias_count, unpaired_raw_free_no_null

        def visit_expr(n: Node):
            nonlocal guarded_ptr_derefs, unguarded_ptr_derefs, guarded_array_access, unguarded_array_access
            nonlocal access_inside_protected_branch, param_tainted_derefs, param_tainted_array
            nonlocal guarded_copy_sink, unguarded_copy_sink, alloc_arith_overflow_risk, realloc_self_overwrite_risk
            nonlocal use_after_free_risk, double_free_risk, pointer_alias_count

            nt = n.type
            if nt == "field_expression":
                has_arrow = any(c.type == "->" for c in n.children)
                if has_arrow:
                    base = resolve_alias(_base_ident(n.child_by_field_name("argument"), src))
                    if base:
                        if mem_state.get(base) == "FREED":
                            use_after_free_risk += 1
                            ast_tokens.append("DFG_UAF_DEREF")
                        if base in tainted_vars:
                            param_tainted_derefs += 1
                        if base in null_g:
                            guarded_ptr_derefs += 1
                            if in_protected:
                                access_inside_protected_branch += 1
                        else:
                            unguarded_ptr_derefs += 1
                            unguarded_deref_vars.add(base)
                            ast_tokens.append("CFG_UNGUARDED_DEREF")
            elif nt == "pointer_expression":
                op = n.child_by_field_name("operator")
                if op and _node_text(op, src) == "*":
                    base = resolve_alias(_base_ident(n.child_by_field_name("argument"), src))
                    if base:
                        if mem_state.get(base) == "FREED":
                            use_after_free_risk += 1
                        if base in null_g:
                            guarded_ptr_derefs += 1
                            if in_protected:
                                access_inside_protected_branch += 1
                        else:
                            unguarded_ptr_derefs += 1
                            unguarded_deref_vars.add(base)
            elif nt == "subscript_expression":
                idx_node = n.child_by_field_name("index")
                arr_base = resolve_alias(_base_ident(n.child_by_field_name("argument"), src))
                if arr_base and mem_state.get(arr_base) == "FREED":
                    use_after_free_risk += 1
                idx_vars = _collect_idents(idx_node, src)
                if idx_vars & tainted_vars:
                    param_tainted_array += 1
                if idx_vars and (idx_vars & bound_g):
                    guarded_array_access += 1
                    if in_protected:
                        access_inside_protected_branch += 1
                    ast_tokens.append("CFG_GUARDED_ARRAY")
                elif idx_vars:
                    unguarded_array_access += 1
                    unguarded_array_idx_vars.update(idx_vars)
                    ast_tokens.append("CFG_UNGUARDED_ARRAY")
            elif nt == "assignment_expression":
                lhs = n.child_by_field_name("left")
                rhs = n.child_by_field_name("right")
                lhs_id = _base_ident(lhs, src)
                rhs_id = _base_ident(rhs, src)
                if lhs_id:
                    rhs_txt = _node_text(rhs, src) if rhs else ""
                    if rhs_txt in ("NULL", "nullptr", "0"):
                        canon = resolve_alias(lhs_id)
                        if canon:
                            mem_state[canon] = "NULLIFIED"
                            freed_without_null_vars.discard(canon)
                    elif rhs and rhs.type == "identifier" and rhs_id and rhs_id != lhs_id:
                        aliases[lhs_id] = resolve_alias(rhs_id) or rhs_id
                        pointer_alias_count += 1
                    rhs_vars = _collect_idents(rhs, src)
                    if rhs_vars & tainted_vars:
                        tainted_vars.add(lhs_id)
            elif nt == "call_expression":
                fn = n.child_by_field_name("function")
                fn_name = _node_text(fn, src) if fn else ""
                args_n = n.child_by_field_name("arguments")
                arg_nodes = [c for c in args_n.named_children] if args_n else []

                if fn_name in ALLOC_FUNCS:
                    for a in arg_nodes:
                        atxt = _node_text(a, src)
                        if any(op in atxt for op in ("+", "*", "<<")):
                            alloc_arith_overflow_risk += 1
                            ast_tokens.append("DFG_ALLOC_ARITH")
                    p_node = n.parent
                    if p_node and p_node.type == "assignment_expression":
                        lhs_id = _base_ident(p_node.child_by_field_name("left"), src)
                        if lhs_id:
                            mem_state[lhs_id] = "ALLOCATED"
                            if fn_name in REALLOC_FUNCS and arg_nodes and _base_ident(arg_nodes[0], src) == lhs_id:
                                realloc_self_overwrite_risk += 1
                elif fn_name in SAFE_NULLIFYING_FREE_FUNCS:
                    if arg_nodes:
                        atxt = _node_text(arg_nodes[0], src)
                        target_id = _base_ident(arg_nodes[0].named_children[0] if arg_nodes[0].type == "pointer_expression" else arg_nodes[0], src)
                        canon = resolve_alias(target_id)
                        if canon and "&" in atxt:
                            mem_state[canon] = "NULLIFIED"
                            freed_without_null_vars.discard(canon)
                elif fn_name in FREE_FUNCS:
                    if arg_nodes:
                        canon = resolve_alias(_base_ident(arg_nodes[0], src))
                        if canon:
                            if mem_state.get(canon) == "FREED":
                                double_free_risk += 1
                                ast_tokens.append("DFG_DOUBLE_FREE")
                            else:
                                mem_state[canon] = "FREED"
                                freed_without_null_vars.add(canon)
                elif fn_name in RAW_MEM_COPY_FUNCS:
                    if len(arg_nodes) >= 3:
                        len_vars = _collect_idents(arg_nodes[2], src)
                        if len_vars and (len_vars & bound_g):
                            guarded_copy_sink += 1
                            ast_tokens.append("DFG_GUARDED_COPY")
                        else:
                            unguarded_copy_sink += 1
                            ast_tokens.append("DFG_UNGUARDED_COPY")
                    else:
                        unguarded_copy_sink += 1
                else:
                    for a in arg_nodes:
                        if a.type == "identifier":
                            canon = resolve_alias(_node_text(a, src))
                            if canon and mem_state.get(canon) == "FREED":
                                use_after_free_risk += 1

            for ch in n.children:
                visit_expr(ch)

        visit_expr(expr_node)

    def walk_cfg(node: Node | None, null_g: set[str], bound_g: set[str], in_protected: bool) -> tuple[set[str], set[str]]:
        nonlocal aborting_guards, non_aborting_checks, deref_before_null_check
        nonlocal bounds_check_after_array, check_bypassed_or_unprotected

        if node is None:
            return null_g, bound_g
        t = node.type

        if t in ("translation_unit", "function_definition", "compound_statement"):
            cur_n, cur_b = set(null_g), set(bound_g)
            for ch in node.named_children:
                if ch.type in ("parameter_list", "function_declarator"):
                    continue
                cur_n, cur_b = walk_cfg(ch, cur_n, cur_b, in_protected)
            return cur_n, cur_b

        if t == "if_statement":
            cond = node.child_by_field_name("condition")
            cons = node.child_by_field_name("consequence")
            alt = node.child_by_field_name("alternative")
            if cond is not None:
                scan_expr_sinks(cond, null_g, bound_g, in_protected)
            ginfo = _extract_condition_guards(cond, src)

            # Record late-guard findings if checked variables were ALREADY used unguarded earlier!
            checked_null = ginfo["null_true"] | ginfo["null_false"]
            checked_bounds = ginfo["bounds_true"] | ginfo["bounds_false"]
            if checked_null & unguarded_deref_vars:
                deref_before_null_check += len(checked_null & unguarded_deref_vars)
                ast_tokens.append("CFG_DEREF_BEFORE_NULL_CHECK")
            if checked_bounds & unguarded_array_idx_vars:
                bounds_check_after_array += len(checked_bounds & unguarded_array_idx_vars)
                ast_tokens.append("CFG_CHECK_AFTER_INDEX")

            cons_exits = _subtree_terminates(cons, src)
            alt_inner = alt.named_children[0] if (alt is not None and alt.type == "else_clause" and alt.named_children) else alt
            alt_exits = _subtree_terminates(alt_inner, src) if alt_inner is not None else False

            if cons_exits and not alt_exits:
                aborting_guards += 1
                walk_cfg(cons, null_g | ginfo["null_true"], bound_g | ginfo["bounds_true"], True)
                if alt_inner is not None:
                    walk_cfg(alt_inner, null_g | ginfo["null_false"], bound_g | ginfo["bounds_false"], True)
                # Fallthrough inherits protection from the negative branch of the aborting guard
                return null_g | ginfo["null_false"], bound_g | ginfo["bounds_false"]
            elif alt_exits and not cons_exits:
                aborting_guards += 1
                walk_cfg(cons, null_g | ginfo["null_true"], bound_g | ginfo["bounds_true"], True)
                walk_cfg(alt_inner, null_g | ginfo["null_false"], bound_g | ginfo["bounds_false"], True)
                return null_g | ginfo["null_true"], bound_g | ginfo["bounds_true"]
            else:
                # Non-aborting check! Inside cons, true-guards hold; AFTER if, guards are NOT guaranteed!
                if checked_null or checked_bounds:
                    non_aborting_checks += 1
                    ast_tokens.append("CFG_NON_ABORTING_CHECK")
                c_n, c_b = walk_cfg(cons, null_g | ginfo["null_true"], bound_g | ginfo["bounds_true"], bool(checked_null or checked_bounds))
                if alt_inner is not None:
                    a_n, a_b = walk_cfg(alt_inner, null_g | ginfo["null_false"], bound_g | ginfo["bounds_false"], bool(checked_null or checked_bounds))
                    return (c_n & a_n), (c_b & a_b)
                else:
                    # Track bypassed guard when check exists with no else and no exit
                    if checked_bounds or checked_null:
                        check_bypassed_or_unprotected += 1
                    return null_g, bound_g

        if t in ("for_statement", "while_statement", "do_statement", "for_range_loop"):
            cond = node.child_by_field_name("condition")
            body = node.child_by_field_name("body")
            ginfo = _extract_condition_guards(cond, src)
            if cond is not None:
                scan_expr_sinks(cond, null_g, bound_g, in_protected)
            walk_cfg(body, null_g | ginfo["null_true"], bound_g | ginfo["bounds_true"], True)
            return null_g, bound_g

        if t == "switch_statement":
            body = node.child_by_field_name("body")
            walk_cfg(body, null_g, bound_g, in_protected)
            return null_g, bound_g

        if t in ("case_statement", "labeled_statement", "else_clause"):
            cur_n, cur_b = set(null_g), set(bound_g)
            for ch in node.named_children:
                cur_n, cur_b = walk_cfg(ch, cur_n, cur_b, in_protected)
            return cur_n, cur_b

        if t == "declaration":
            # Track pointer alias initialization: int *p = q; or p = malloc(...)
            for ch in node.named_children:
                if ch.type == "init_declarator":
                    decl = ch.child_by_field_name("declarator")
                    val = ch.child_by_field_name("value")
                    lhs_id = _base_ident(decl, src)
                    if lhs_id and val is not None:
                        scan_expr_sinks(val, null_g, bound_g, in_protected)
                        rhs_id = _base_ident(val, src)
                        if val.type == "identifier" and rhs_id:
                            aliases[lhs_id] = resolve_alias(rhs_id) or rhs_id
                        if _collect_idents(val, src) & tainted_vars:
                            tainted_vars.add(lhs_id)
                        if val.type == "call_expression":
                            fn = val.child_by_field_name("function")
                            if fn and _node_text(fn, src) in ALLOC_FUNCS:
                                mem_state[lhs_id] = "ALLOCATED"
            return null_g, bound_g

        # Expression/return statements
        scan_expr_sinks(node, null_g, bound_g, in_protected)
        return null_g, bound_g

    walk_cfg(root, set(), set(), False)
    unpaired_raw_free_no_null = len(freed_without_null_vars)

    stmts_denom = max(float(stmt_count), 1.0)
    exprs_denom = max(float(expr_count), 1.0)
    nodes_denom = max(float(ast_nodes), 1.0)
    total_derefs = guarded_ptr_derefs + unguarded_ptr_derefs
    total_arrays = guarded_array_access + unguarded_array_access
    total_cmps = strict_lt_gt + inclusive_le_ge

    vec = [
        1.0 if root.has_error else 0.0,
        float(error_nodes),
        float(error_nodes / nodes_denom),
        1.0 if used_cpp else 0.0,
        float(math.log1p(ast_nodes)),
        float(max_depth),
        float(math.log1p(stmt_count)),
        float(math.log1p(expr_count)),
        float(math.log1p(var_decl_count)),
        float(math.log1p(ptr_decl_count)),
        float(param_count),
        float(ptr_param_count),
        float(math.log1p(array_access_count)),
        float(math.log1p(assign_count)),
        float(math.log1p(cmp_count)),
        float(math.log1p(if_count)),
        float(math.log1p(loop_count)),
        float(max_loop_depth),
        float(math.log1p(switch_count)),
        float(switch_missing_default),
        float(math.log1p(call_count)),
        float(math.log1p(return_count)),
        float(math.log1p(neg_return_count)),
        float(math.log1p(goto_count)),
        float(math.log1p(cast_count)),
        float(math.log1p(arith_count)),
        float(math.log1p(ptr_deref_count)),
        float(math.log1p(alloc_count)),
        float(math.log1p(free_count)),
        float(math.log1p(safe_null_free_count)),
        float(math.log1p(mem_op_count)),
        float(math.log1p(unsafe_api_count)),
        float(math.log1p(bounded_api_count)),
        # Normalized formatting-independent densities
        float(ptr_deref_count / stmts_denom),
        float(array_access_count / stmts_denom),
        float((if_count + loop_count + switch_count) / stmts_denom),
        float((mem_op_count + alloc_count + free_count) / stmts_denom),
        float(arith_count / exprs_denom),
        float(call_count / stmts_denom),
        float(var_decl_count / stmts_denom),
        # Phase 3 CFG & check-before-use
        float(math.log1p(aborting_guards)),
        float(math.log1p(non_aborting_checks)),
        float(aborting_guards / max(aborting_guards + non_aborting_checks, 1)),
        float(math.log1p(guarded_ptr_derefs)),
        float(math.log1p(unguarded_ptr_derefs)),
        float(unguarded_ptr_derefs / max(total_derefs, 1)),
        float(math.log1p(deref_before_null_check)),
        float(math.log1p(guarded_array_access)),
        float(math.log1p(unguarded_array_access)),
        float(unguarded_array_access / max(total_arrays, 1)),
        float(math.log1p(bounds_check_after_array)),
        float(math.log1p(access_inside_protected_branch)),
        float(math.log1p(check_bypassed_or_unprotected)),
        # Phase 4 Def-use & memory safety
        float(math.log1p(param_tainted_derefs)),
        float(math.log1p(param_tainted_array)),
        float(math.log1p(guarded_copy_sink)),
        float(math.log1p(unguarded_copy_sink)),
        float(math.log1p(alloc_arith_overflow_risk)),
        float(math.log1p(realloc_self_overwrite_risk)),
        float(math.log1p(use_after_free_risk)),
        float(math.log1p(double_free_risk)),
        float(math.log1p(unpaired_raw_free_no_null)),
        float(math.log1p(pointer_alias_count)),
        # Phase 5 boundary operators
        float(math.log1p(strict_lt_gt)),
        float(math.log1p(inclusive_le_ge)),
        float(inclusive_le_ge / max(total_cmps, 1)),
        float(math.log1p(off_by_one_risk)),
    ]

    diag = {
        "parse_has_error": bool(root.has_error),
        "error_nodes": int(error_nodes),
        "used_cpp": bool(used_cpp),
        "aborting_guards": aborting_guards,
        "non_aborting_checks": non_aborting_checks,
        "unguarded_ptr_derefs": unguarded_ptr_derefs,
        "guarded_ptr_derefs": guarded_ptr_derefs,
        "deref_before_null_check": deref_before_null_check,
        "unguarded_array_access": unguarded_array_access,
        "guarded_array_access": guarded_array_access,
        "bounds_check_after_array": bounds_check_after_array,
        "guarded_copy_sink": guarded_copy_sink,
        "unguarded_copy_sink": unguarded_copy_sink,
        "safe_nullifying_free_count": safe_null_free_count,
        "unpaired_raw_free_no_null": unpaired_raw_free_no_null,
        "use_after_free_risk": use_after_free_risk,
        "double_free_risk": double_free_risk,
    }
    return vec, diag, ast_tokens


class TreeSitterASTCFGDFGExtractor(BaseEstimator, TransformerMixin):
    """67-feature Tree-sitter C/C++ AST + CFG + Def-Use structural extractor."""

    feature_names_ = AST_CFG_DFG_FEATURE_NAMES

    def fit(self, X, y=None):
        return self

    def transform(self, X):
        rows = [analyze_function_ast_cfg_dfg(str(code))[0] for code in X]
        return np.asarray(rows, dtype=np.float32)

    def get_feature_names_out(self, input_features=None):
        return np.asarray(AST_CFG_DFG_FEATURE_NAMES)
