"""Phase 7: Independent Hybrid Triage Report (Semgrep SAST Findings + ML Risk Estimation).

Strictly separates:
  - `ml_risk_assessment`: statistical AST+CFG+DFG+Lexical risk estimate + confidence + limitations
  - `semgrep_sast_findings`: deterministic rule-based findings (rule_id, severity, line/col, message)
Never treats an ML prediction as a confirmed vulnerability and never uses Semgrep outputs as ML labels.
"""

from __future__ import annotations

from typing import Any


def build_hybrid_triage_report(
    ml_explanation: dict[str, Any],
    semgrep_findings: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Combine independent Semgrep SAST findings and ML function-level risk estimation clearly."""
    findings = list(semgrep_findings or [])
    confirmed_sast_count = len(findings)
    high_or_error = sum(
        1
        for f in findings
        if str(f.get("severity", "")).upper() in ("ERROR", "HIGH", "CRITICAL")
    )

    ml_is_high_risk = ml_explanation.get("predicted_class") == 1
    if confirmed_sast_count > 0 and ml_is_high_risk:
        combined_triage = "high_priority_review_both_flagged"
        triage_summary = (
            f"Semgrep matched {confirmed_sast_count} deterministic rule(s) "
            f"({high_or_error} high/error) and ML risk estimator also scored the function as potentially insecure."
        )
    elif confirmed_sast_count > 0:
        combined_triage = "confirmed_sast_rule_match"
        triage_summary = (
            f"Semgrep matched {confirmed_sast_count} deterministic rule(s); ML risk score was low/secure."
        )
    elif ml_is_high_risk:
        combined_triage = "ml_statistical_review_suggested"
        triage_summary = (
            "No deterministic Semgrep rule matched; ML statistical estimator flagged structural/dataflow risk patterns for manual review (NOT a confirmed vulnerability)."
        )
    else:
        combined_triage = "low_observed_risk"
        triage_summary = "Neither Semgrep rules nor the ML risk estimator flagged elevated risk."

    return {
        "combined_triage_tier": combined_triage,
        "triage_summary": triage_summary,
        "ml_risk_assessment": {
            "source": "ForgeFlow ML Statistical Risk Estimator (AST/CFG/DFG + Lexical)",
            "is_confirmed_vulnerability": False,
            "prediction": ml_explanation.get("prediction"),
            "predicted_class": ml_explanation.get("predicted_class"),
            "insecure_probability": ml_explanation.get("insecure_probability"),
            "secure_probability": ml_explanation.get("secure_probability"),
            "confidence_level": ml_explanation.get("confidence_level"),
            "probability_calibrated": ml_explanation.get("probability_calibrated"),
            "parser_status": ml_explanation.get("parser_status"),
            "structural_and_dataflow_evidence": ml_explanation.get("structural_and_dataflow_evidence", []),
            "top_pattern_drivers": ml_explanation.get("top_pattern_drivers", []),
            "limitations": ml_explanation.get("limitations", []),
            "disclaimer": ml_explanation.get("disclaimer"),
        },
        "semgrep_sast_findings": {
            "source": "Semgrep Rule-Based Static Analysis",
            "finding_count": confirmed_sast_count,
            "high_severity_count": high_or_error,
            "findings": [
                {
                    "rule_id": f.get("check_id") or f.get("rule_id"),
                    "severity": f.get("severity") or f.get("extra", {}).get("severity"),
                    "path": f.get("path"),
                    "start_line": f.get("start_line") or f.get("start", {}).get("line"),
                    "end_line": f.get("end_line") or f.get("end", {}).get("line"),
                    "message": f.get("message") or f.get("extra", {}).get("message"),
                }
                for f in findings
            ],
        },
    }
