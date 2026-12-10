import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Clock,
  Cpu,
  History,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  fetchMlHealth,
  fetchMlModelInfo,
  fetchProjectMlPredictions,
  predictCFunctionRisk,
} from '../../services/api';
import { formatProjectDateTime } from '../../utils/projectHelpers';

const MAX_ML_CODE_CHARS = 100000;

const EXAMPLE_C_FUNCTIONS = {
  uncheckedCopy: `void copy_user_tag(char *dst, const char *src) {\n    strcpy(dst, src);\n}`,
  boundedCopy: `int copy_user_tag_safe(char *dst, size_t dst_size, const char *src) {\n    if (!dst || !src || dst_size == 0) {\n        return -1;\n    }\n    snprintf(dst, dst_size, "%s", src);\n    return 0;\n}`,
  cppVectorSum: `#include <vector>\nint sum_values(const std::vector<int>& values) {\n    int total = 0;\n    for (int value : values) {\n        total += value;\n    }\n    return total;\n}`,
};

function formatPct(prob) {
  if (typeof prob !== 'number' || Number.isNaN(prob)) return '—';
  return `${(prob * 100).toFixed(1)}%`;
}

export default function MlPredictionSection({ selectedProjectId }) {
  const [mlHealth, setMlHealth] = useState(null);
  const [modelInfo, setModelInfo] = useState(null);
  const [loadingInfo, setLoadingInfo] = useState(true);

  const [codeInput, setCodeInput] = useState('');
  const [predicting, setPredicting] = useState(false);
  const [predictionError, setPredictionError] = useState(null);
  const [predictionResult, setPredictionResult] = useState(null);

  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadMlMetadata() {
      setLoadingInfo(true);
      try {
        const [healthRes, infoRes] = await Promise.all([
          fetchMlHealth(controller.signal),
          fetchMlModelInfo(controller.signal).catch(() => null),
        ]);
        setMlHealth(healthRes || null);
        setModelInfo(infoRes?.data || null);
      } catch (err) {
        if (err.name !== 'AbortError') {
          setMlHealth({ available: false });
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingInfo(false);
        }
      }
    }

    loadMlMetadata();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedProjectId) {
      setHistory([]);
      return undefined;
    }

    const controller = new AbortController();

    async function loadHistory() {
      setLoadingHistory(true);
      try {
        const res = await fetchProjectMlPredictions(
          selectedProjectId,
          controller.signal
        );
        setHistory(Array.isArray(res?.data) ? res.data : []);
      } catch {
        if (!controller.signal.aborted) {
          setHistory([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingHistory(false);
        }
      }
    }

    loadHistory();
    return () => controller.abort();
  }, [selectedProjectId]);

  const handlePredict = async (event) => {
    event.preventDefault();
    if (predicting) return;

    setPredictionError(null);
    if (!codeInput.trim()) {
      setPredictionError('Please enter a C or C++ source-code function to analyze.');
      return;
    }
    if (codeInput.length > MAX_ML_CODE_CHARS) {
      setPredictionError(
        `Code snippet exceeds maximum length of ${MAX_ML_CODE_CHARS.toLocaleString()} characters.`
      );
      return;
    }

    setPredicting(true);
    try {
      const res = await predictCFunctionRisk({
        code: codeInput,
        ...(selectedProjectId ? { project_id: Number(selectedProjectId) } : {}),
      });
      const result = res?.data;
      setPredictionResult(result || null);
      if (result && selectedProjectId) {
        setHistory((prev) => [result, ...prev.slice(0, 24)]);
      }
    } catch (err) {
      setPredictionError(
        err.message || 'Unable to run ML vulnerability risk prediction.'
      );
    } finally {
      setPredicting(false);
    }
  };

  const testMetrics = modelInfo?.final_test_metrics;
  const isInsecure = predictionResult?.predicted_class === 1;

  return (
    <section
      aria-label="ML-Based Vulnerability Risk Prediction"
      className="space-y-5 border-t border-slate-800/80 pt-7"
    >
      {/* Section Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-violet-400/30 bg-violet-500/15 text-violet-300">
              <Brain className="h-4 w-4" aria-hidden="true" />
            </span>
            <h3 className="text-base font-semibold tracking-tight text-slate-100">
              ML-Based Vulnerability Risk Prediction
            </h3>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                mlHealth?.available
                  ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-400/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {loadingInfo
                ? 'Checking Model...'
                : mlHealth?.available
                  ? 'C Model Ready'
                  : 'Model Unavailable'}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            Validates C and C++ function submissions against production pipeline{' '}
            <code className="font-mono text-slate-300">
              v{modelInfo?.model_version || '1.2.0'}
            </code>{' '}
            (trained on Devign C functions; heuristic for C++).
          </p>
        </div>
      </div>

      {/* Distinction & Experimental Disclaimer */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/25 bg-[#0c1428]/85 px-4 py-3 text-xs text-slate-300">
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            <span className="font-medium text-slate-100">
              Semgrep vs. ML Scope:
            </span>{' '}
            <strong className="text-cyan-200">Semgrep Results</strong> come from
            rule-based multi-language static analysis on uploaded ZIP projects.{' '}
            <strong className="text-violet-200">ML Results</strong> come from a
            separate TF-IDF + Logistic Regression model trained strictly on C
            functions.
          </p>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-violet-500/25 bg-[#12132c]/80 px-4 py-3 text-xs text-slate-300">
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-violet-300"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            ML predictions are experimental pattern-based estimates. They do not
            prove that source code is secure or vulnerable and should not
            replace code review or security testing.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: C Function Input & Predict Action */}
        <form
          onSubmit={handlePredict}
          className="ff-glass-card flex flex-col justify-between rounded-2xl p-5 sm:p-6 lg:col-span-7"
        >
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <label
                  htmlFor="ml-c-code-input"
                  className="text-sm font-semibold text-slate-100"
                >
                  C / C++ Function Input
                </label>
                <p className="text-xs text-slate-400">
                  Paste a C or C++ function (unsupported languages &amp; syntax errors are rejected)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCodeInput(EXAMPLE_C_FUNCTIONS.uncheckedCopy);
                    setPredictionError(null);
                  }}
                  className="rounded-lg border border-slate-700/80 bg-[#0d1527] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-blue-400/45 hover:text-white"
                >
                  Example: strcpy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCodeInput(EXAMPLE_C_FUNCTIONS.boundedCopy);
                    setPredictionError(null);
                  }}
                  className="rounded-lg border border-slate-700/80 bg-[#0d1527] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-blue-400/45 hover:text-white"
                >
                  Example: snprintf
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCodeInput(EXAMPLE_C_FUNCTIONS.cppVectorSum);
                    setPredictionError(null);
                  }}
                  className="rounded-lg border border-slate-700/80 bg-[#0d1527] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-blue-400/45 hover:text-white"
                >
                  Example: C++
                </button>
              </div>
            </div>

            <textarea
              id="ml-c-code-input"
              rows={9}
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value);
                if (predictionError) setPredictionError(null);
              }}
              placeholder={`int parse_header(const char *buf, size_t len) {\n    /* Paste a C function here... */\n}`}
              className="w-full rounded-xl border border-slate-800/90 bg-[#060b16] p-3.5 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/15 focus:outline-none"
            />

            {predictionError && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                  aria-hidden="true"
                />
                <span>{predictionError}</span>
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
            <span
              className={`font-mono text-[11px] ${
                codeInput.length > MAX_ML_CODE_CHARS
                  ? 'font-semibold text-rose-400'
                  : codeInput.length > MAX_ML_CODE_CHARS * 0.9
                    ? 'text-amber-300'
                    : 'text-slate-500'
              }`}
            >
              {codeInput.length.toLocaleString()} / {MAX_ML_CODE_CHARS.toLocaleString()} chars
            </span>

            <div className="flex items-center gap-2.5">
              {(codeInput || predictionResult || predictionError) && (
                <button
                  type="button"
                  disabled={predicting}
                  onClick={() => {
                    setCodeInput('');
                    setPredictionError(null);
                    setPredictionResult(null);
                  }}
                  className="rounded-xl border border-slate-700/80 bg-[#0d1527] px-3.5 py-2 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-white disabled:opacity-50"
                >
                  Clear
                </button>
              )}

              <button
                type="submit"
                disabled={predicting || !mlHealth?.available}
                className="ff-gradient-btn inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-55"
              >
                {predicting ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Sparkles
                    className="h-3.5 w-3.5 text-cyan-200"
                    aria-hidden="true"
                  />
                )}
                <span>{predicting ? 'Predicting...' : 'Predict Risk'}</span>
              </button>
            </div>
          </div>
        </form>

        {/* Right: Prediction Result Card & Model Metadata */}
        <div className="space-y-5 lg:col-span-5">
          {/* Prediction Result Card */}
          <div className="ff-glass-card rounded-2xl p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-slate-100">
                Prediction Result
              </h4>
              <div className="flex items-center gap-1.5">
                {predictionResult?.detected_language && (
                  <span className="rounded-md border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-200">
                    {predictionResult.detected_language}
                  </span>
                )}
                {predictionResult?.model_version && (
                  <span className="rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                    v{predictionResult.model_version}
                  </span>
                )}
              </div>
            </div>

            {!predictionResult ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-[#080d1a]/65 px-4 py-8 text-center">
                <p className="text-xs font-medium text-slate-300">
                  No prediction run yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Submit a C function on the left to inspect estimated Secure
                  vs. Insecure probabilities.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div
                  className={`flex items-center justify-between rounded-xl border p-3.5 ${
                    isInsecure
                      ? 'border-amber-500/35 bg-amber-500/10'
                      : 'border-emerald-500/30 bg-emerald-500/10'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {isInsecure ? (
                      <ShieldAlert
                        className="h-5 w-5 text-amber-300"
                        aria-hidden="true"
                      />
                    ) : (
                      <ShieldCheck
                        className="h-5 w-5 text-emerald-300"
                        aria-hidden="true"
                      />
                    )}
                    <div>
                      <p className="text-xs font-semibold text-slate-100">
                        {isInsecure ? 'Potentially Insecure (ML Estimate)' : 'Likely Secure (ML Estimate)'}
                      </p>
                      <p className="font-mono text-[10px] text-slate-400">
                        Class {predictionResult.predicted_class} ({predictionResult.predicted_label}) · Not a confirmed vulnerability
                      </p>
                    </div>
                  </div>
                </div>

                {predictionResult.language_note && (
                  <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/30 px-3 py-2 text-[11px] leading-relaxed text-cyan-100">
                    {predictionResult.language_note}
                  </div>
                )}

                {/* Probability Bars */}
                <div className="space-y-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-300">Secure Probability</span>
                      <span className="font-mono font-semibold text-emerald-300">
                        {formatPct(predictionResult.secure_probability)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-300"
                        style={{
                          width: `${Math.round(
                            (predictionResult.secure_probability || 0) * 100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-300">
                        Insecure Probability
                      </span>
                      <span className="font-mono font-semibold text-violet-300">
                        {formatPct(predictionResult.insecure_probability)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 to-violet-500 transition-all duration-300"
                        style={{
                          width: `${Math.round(
                            (predictionResult.insecure_probability || 0) * 100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>

                {predictionResult.code_hash && (
                  <p className="truncate font-mono text-[10px] text-slate-500">
                    SHA-256: {predictionResult.code_hash}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Model Information Card */}
          <div className="ff-glass-card rounded-2xl p-5 sm:p-6">
            <div className="mb-3 flex items-center gap-2">
              <Cpu className="h-4 w-4 text-cyan-300" aria-hidden="true" />
              <h4 className="text-sm font-semibold text-slate-100">
                Model Information
              </h4>
            </div>

            {!modelInfo ? (
              <p className="text-xs text-slate-400">
                Model metadata is unavailable until the training and evaluation
                artifacts are generated in `ml/`.
              </p>
            ) : (
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Model</dt>
                  <dd className="text-right font-medium text-slate-200">
                    {modelInfo.model_name}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Dataset</dt>
                  <dd className="text-right text-slate-200">
                    {modelInfo.dataset_name}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Supported Language</dt>
                  <dd className="font-mono text-cyan-300">
                    {modelInfo.supported_language} (C++ Heuristic)
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Training Samples</dt>
                  <dd className="font-mono text-slate-200">
                    {modelInfo.training_sample_count?.toLocaleString() ?? '—'}
                  </dd>
                </div>
                {testMetrics && (
                  <div className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-800/80 pt-3 text-center sm:grid-cols-3">
                    <div className="rounded-lg border border-slate-800 bg-[#080d1a]/80 p-2">
                      <p className="text-[10px] text-slate-400">Test Acc</p>
                      <p className="mt-0.5 font-mono text-xs font-semibold text-slate-100">
                        {(testMetrics.accuracy * 100).toFixed(1)}%
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#080d1a]/80 p-2">
                      <p className="text-[10px] text-slate-400">Insecure F1</p>
                      <p className="mt-0.5 font-mono text-xs font-semibold text-violet-300">
                        {testMetrics.insecure_f1?.toFixed(3)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#080d1a]/80 p-2">
                      <p className="text-[10px] text-slate-400">ROC-AUC</p>
                      <p className="mt-0.5 font-mono text-xs font-semibold text-cyan-300">
                        {testMetrics.roc_auc?.toFixed(3)}
                      </p>
                    </div>
                  </div>
                )}
              </dl>
            )}
          </div>
        </div>
      </div>

      {/* Previous ML Prediction History for Selected Project */}
      <div className="ff-glass-card rounded-2xl p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-blue-400/25 bg-blue-500/12 text-blue-300">
              <History className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-slate-100">
                Previous ML Prediction History
              </h4>
              <p className="text-xs text-slate-400">
                Metadata only (SHA-256 fingerprint, label, and probabilities —
                raw code is not stored)
              </p>
            </div>
          </div>
          <span className="rounded-lg border border-slate-800 bg-[#080d1a] px-2.5 py-1 text-[11px] font-medium text-slate-300">
            {history.length} {history.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        {loadingHistory ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
          </div>
        ) : history.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-800 bg-[#080d1a]/60 px-4 py-5 text-center text-xs text-slate-400">
            No ML predictions recorded for this project yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-4">Prediction</th>
                  <th className="py-2.5 pr-4">Secure Prob</th>
                  <th className="py-2.5 pr-4">Insecure Prob</th>
                  <th className="py-2.5 pr-4">Code SHA-256</th>
                  <th className="py-2.5">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {history.map((item) => {
                  const insecure = item.predicted_class === 1;
                  return (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
                            insecure
                              ? 'border-amber-400/35 bg-amber-500/12 text-amber-200'
                              : 'border-emerald-400/35 bg-emerald-500/12 text-emerald-200'
                          }`}
                        >
                          {insecure ? (
                            <ShieldAlert className="h-3 w-3" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          {insecure ? 'Potentially Insecure' : 'Secure'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-emerald-300">
                        {formatPct(item.secure_probability)}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-violet-300">
                        {formatPct(item.insecure_probability)}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-400">
                        {String(item.code_hash || '').slice(0, 14)}…
                      </td>
                      <td className="py-2.5 whitespace-nowrap text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {formatProjectDateTime(item.created_at)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
