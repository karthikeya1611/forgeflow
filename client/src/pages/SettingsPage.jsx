import { useEffect, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Database,
  Loader2,
  Lock,
  RefreshCw,
  Server,
  Settings,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  fetchCopilotHealth,
  fetchHealth,
  fetchMlHealth,
} from '../services/api';

function StatusBadge({ ok, loading, okText = 'Connected', failText = 'Unavailable' }) {
  if (loading) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        Checking
      </span>
    );
  }
  return ok ? (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      {okText}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
      <XCircle className="h-3 w-3" aria-hidden="true" />
      {failText}
    </span>
  );
}

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [sysHealth, setSysHealth] = useState(null);
  const [mlHealth, setMlHealth] = useState(null);
  const [copilotHealth, setCopilotHealth] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDiagnostics() {
      setLoading(true);
      const [h, ml, cop] = await Promise.all([
        fetchHealth(controller.signal).catch(() => null),
        fetchMlHealth(controller.signal).catch(() => null),
        fetchCopilotHealth(controller.signal).catch(() => null),
      ]);
      if (!controller.signal.aborted) {
        setSysHealth(h);
        setMlHealth(ml);
        setCopilotHealth(cop);
        setLoading(false);
      }
    }

    loadDiagnostics();
    return () => controller.abort();
  }, [reloadTick]);

  return (
    <div className="space-y-6">
      <section className="ff-hero-surface relative overflow-hidden rounded-2xl p-6 sm:p-7">
        <div
          aria-hidden="true"
          className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-45"
        />
        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/12 px-3 py-1 text-[11px] font-medium text-cyan-200">
              <Settings className="h-3.5 w-3.5 text-blue-300" />
              Read-Only Runtime Diagnostics
            </span>
            <h2 className="mt-3 text-xl font-bold tracking-tight text-white sm:text-2xl">
              Workspace Settings &amp; System Status
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300/90 sm:text-sm">
              Inspect live backend, PostgreSQL, ML runtime, and AI Copilot integration health. Server secrets stay isolated inside server environment configuration.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReloadTick((n) => n + 1)}
            disabled={loading}
            className="ff-gradient-btn inline-flex items-center gap-2 self-start rounded-xl px-4 py-2.5 text-xs font-medium text-white disabled:opacity-60 sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="ff-glass-card rounded-2xl p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-400/25 bg-blue-500/12 text-blue-300">
                <Server className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100">Express Backend</h3>
                <p className="text-xs text-slate-400">
                  Environment: {sysHealth?.environment || 'unknown'}
                </p>
              </div>
            </div>
            <StatusBadge ok={sysHealth?.status === 'ok'} loading={loading} okText="Running" />
          </div>
          <p className="mt-4 text-xs text-slate-400">
            Uptime: {sysHealth?.uptimeSeconds !== undefined ? `${sysHealth.uptimeSeconds}s` : '—'}
          </p>
        </div>

        <div className="ff-glass-card rounded-2xl p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-400/25 bg-cyan-500/12 text-cyan-300">
                <Database className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100">PostgreSQL Database</h3>
                <p className="text-xs text-slate-400">forgeflow_db via server/.env</p>
              </div>
            </div>
            <StatusBadge
              ok={sysHealth?.database?.status === 'connected'}
              loading={loading}
              okText="Connected"
            />
          </div>
          <p className="mt-4 text-xs text-slate-400">
            Connection credentials and DATABASE_URL remain server-side only.
          </p>
        </div>

        <div className="ff-glass-card rounded-2xl p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-500/12 text-violet-300">
                <Brain className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100">ML Risk Prediction Runtime</h3>
                <p className="text-xs text-slate-400">
                  {mlHealth?.modelVersion ? `Pipeline v${mlHealth.modelVersion} (${mlHealth.supportedLanguage} only)` : 'Python venv + joblib'}
                </p>
              </div>
            </div>
            <StatusBadge
              ok={Boolean(mlHealth?.available)}
              loading={loading}
              okText="Ready"
            />
          </div>
          <p className="mt-4 text-xs text-slate-400">
            Python configured: {mlHealth?.pythonConfigured ? 'Yes' : 'No'} · Model artifact: {mlHealth?.artifactReady ? 'Loaded' : 'Missing'}
          </p>
        </div>

        <div className="ff-glass-card rounded-2xl p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-400/25 bg-indigo-500/12 text-indigo-300">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100">AI Copilot Provider</h3>
                <p className="text-xs text-slate-400">
                  {copilotHealth?.model ? `Model: ${copilotHealth.model}` : 'OpenAI-compatible server adapter'}
                </p>
              </div>
            </div>
            <StatusBadge
              ok={Boolean(copilotHealth?.available)}
              loading={loading}
              okText="Configured"
              failText={copilotHealth === null ? 'Unavailable' : 'Unconfigured'}
            />
          </div>
          <p className="mt-4 text-xs text-slate-400">
            API keys are stored exclusively in server/.env and never transmitted to the browser.
          </p>
        </div>
      </section>

      <section className="ff-glass-card flex items-start gap-3 rounded-2xl p-5 text-xs text-slate-300">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <div>
          <h3 className="font-semibold text-slate-100">
            User Accounts &amp; Editable Server Settings (Not Implemented)
          </h3>
          <p className="mt-1 leading-relaxed text-slate-400">
            ForgeFlow currently operates as a single-developer local workspace. Role-based authentication, multi-user tokens, and in-browser environment editing are intentionally disabled for security; configure backend environment variables directly in <code className="font-mono text-slate-300">server/.env</code>.
          </p>
        </div>
      </section>
    </div>
  );
}
