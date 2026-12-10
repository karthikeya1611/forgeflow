"""Shared feature extractors for ForgeFlow C vulnerability risk ML pipeline."""

from __future__ import annotations

import re

import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin


class CRiskStructuralFeatures(BaseEstimator, TransformerMixin):
    """Extract lightweight, interpretable C risk structural indicators."""

    UNSAFE_CALLS_RE = re.compile(
        r"\b(strcpy|strcat|sprintf|vsprintf|gets|scanf|sscanf|memcpy|memmove|strncpy|snprintf|malloc|calloc|realloc|free|alloca|system|popen)\b"
    )
    BOUNDS_CHECK_RE = re.compile(
        r"\b(sizeof|NULL|nullptr|return\s+-1|EINVAL|ENOMEM)\b"
    )
    POINTER_OPS_RE = re.compile(r"(->|\*[A-Za-z_]|\[[^\]]+\])")

    def fit(self, X, y=None):
        return self

    def transform(self, X):
        rows = []
        for code in X:
            s = str(code)
            lines = max(1, s.count("\n") + 1)
            length = max(1, len(s))
            unsafe_calls = len(self.UNSAFE_CALLS_RE.findall(s))
            bounds_checks = len(self.BOUNDS_CHECK_RE.findall(s))
            ptr_ops = len(self.POINTER_OPS_RE.findall(s))
            ifs = len(re.findall(r"\bif\s*\(", s))
            loops = len(re.findall(r"\b(for|while)\s*\(", s))
            gotos = len(re.findall(r"\bgoto\b", s))
            rows.append([
                float(np.log1p(length)),
                float(np.log1p(lines)),
                float(np.log1p(unsafe_calls)),
                float(np.log1p(bounds_checks)),
                float(np.log1p(ptr_ops)),
                float(np.log1p(ifs)),
                float(np.log1p(loops)),
                float(np.log1p(gotos)),
                float(unsafe_calls / (bounds_checks + 1.0)),
                float(ptr_ops / lines),
            ])
        return np.asarray(rows, dtype=np.float32)
