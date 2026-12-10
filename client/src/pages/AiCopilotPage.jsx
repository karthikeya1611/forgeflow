import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bug,
  CheckCircle2,
  Code2,
  FileText,
  FlaskConical,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import EmptyState from '../components/EmptyState';
import CopilotMessageView from '../components/copilot/CopilotMessageView';
import {
  createGeneralConversation,
  createProjectConversation,
  deleteCopilotConversation,
  fetchAnalysisFindings,
  fetchConversationMessages,
  fetchCopilotHealth,
  fetchGeneralConversations,
  fetchProjectAnalysisRuns,
  fetchProjectConversations,
  fetchProjects,
  fetchProjectUploads,
  sendCopilotMessage,
} from '../services/api';
import { formatProjectDateTime } from '../utils/projectHelpers';

const GENERAL_SCOPE = 'general';
const STORAGE_SCOPE_KEY = 'forgeflow.copilot.scope';
const STORAGE_CONV_PREFIX = 'forgeflow.copilot.activeConv.';
const STORAGE_CONSENT_KEY = 'forgeflow.copilot.consentedScopes';

const AI_MODES = [
  { id: 'general_chat', label: 'General AI', icon: Sparkles },
  { id: 'explain_code', label: 'Explain Code', icon: Code2 },
  { id: 'project_qa', label: 'Ask Project', icon: MessageSquare },
  { id: 'explain_bug', label: 'Explain Bug', icon: Bug },
  { id: 'suggest_fix', label: 'Suggest Fix', icon: Wrench },
  { id: 'generate_tests', label: 'Generate Tests', icon: FlaskConical },
  { id: 'generate_docs', label: 'Generate Documentation', icon: BookOpen },
];

const GENERAL_QUICK_PROMPTS = [
  {
    label: 'Explain pointers in C++.',
    mode: 'general_chat',
    message: 'Explain pointers in C++ with clear examples and common pitfalls.',
  },
  {
    label: 'What is React?',
    mode: 'general_chat',
    message: 'What is React, how do components and state work, and when should you use it?',
  },
  {
    label: 'Explain REST APIs.',
    mode: 'general_chat',
    message: 'Explain REST APIs, HTTP methods, status codes, and JSON payloads with an example.',
  },
  {
    label: 'Explain binary search.',
    mode: 'general_chat',
    message: 'Explain binary search with its time complexity and an example implementation.',
  },
];

const PROJECT_QUICK_PROMPTS = [
  {
    label: 'Explain my project architecture.',
    mode: 'project_qa',
    message: 'Explain the overall project architecture and main entry points.',
  },
  {
    label: 'Find the authentication implementation.',
    mode: 'project_qa',
    message: 'Where is authentication or request validation implemented in this project?',
  },
  {
    label: 'Explain the latest Semgrep finding.',
    mode: 'explain_bug',
    message:
      'Explain what the selected Semgrep finding means, when it becomes risky, and how to investigate it.',
  },
  {
    label: 'Generate unit tests for a function.',
    mode: 'generate_tests',
    message:
      'Generate unit tests covering normal, boundary, and invalid input cases for the selected or main project function.',
  },
  {
    label: 'Suggest improvements for this code.',
    mode: 'suggest_fix',
    message:
      'Review the retrieved code or selected snippet and suggest a safer, cleaner implementation.',
  },
];

function readStoredConsent() {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_CONSENT_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function readStoredScope() {
  try {
    return window.sessionStorage.getItem(STORAGE_SCOPE_KEY) || '';
  } catch {
    return '';
  }
}

function readStoredConvId(scope) {
  try {
    const raw = window.sessionStorage.getItem(`${STORAGE_CONV_PREFIX}${scope}`);
    return raw ? Number(raw) : null;
  } catch {
    return null;
  }
}

export default function AiCopilotPage({ onNavigateProjects, onNotify }) {
  const [copilotHealth, setCopilotHealth] = useState(null);
  const [projects, setProjects] = useState([]);
  const [loadingInit, setLoadingInit] = useState(true);
  const [selectedProjectId, setSelectedProjectId] = useState(() => readStoredScope());

  const [uploads, setUploads] = useState([]);
  const [selectedUploadId, setSelectedUploadId] = useState('');
  const [findings, setFindings] = useState([]);
  const [selectedFindingId, setSelectedFindingId] = useState('');

  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [mode, setMode] = useState('general_chat');
  const [messageInput, setMessageInput] = useState('');
  const [selectedCodeInput, setSelectedCodeInput] = useState('');
  const [showCodeSnippetBox, setShowCodeSnippetBox] = useState(false);

  const [consentedProjects, setConsentedProjects] = useState(() =>
    readStoredConsent()
  );
  const [sending, setSending] = useState(false);
  const [creatingConv, setCreatingConv] = useState(false);
  const [initError, setInitError] = useState(null);
  const [healthError, setHealthError] = useState(null);
  const [initReloadToken, setInitReloadToken] = useState(0);
  const [errorMsg, setErrorMsg] = useState(null);
  const skipNextFetchConvIdRef = useRef(null);

  // Initial load: copilot health + projects list
  useEffect(() => {
    const controller = new AbortController();

    async function loadInitial() {
      setLoadingInit(true);
      setInitError(null);
      setHealthError(null);
      try {
        const [healthResult, projectsResult] = await Promise.allSettled([
          fetchCopilotHealth(controller.signal),
          fetchProjects(
            { sortBy: 'updated_at', sortOrder: 'desc' },
            controller.signal
          ),
        ]);

        if (controller.signal.aborted) return;

        if (healthResult.status === 'fulfilled') {
          setCopilotHealth(healthResult.value || null);
        } else {
          const hErr = healthResult.reason;
          setCopilotHealth(null);
          if (hErr?.name !== 'AbortError') {
            setHealthError(
              hErr?.message || 'Unable to verify AI provider health.'
            );
          }
        }

        if (projectsResult.status === 'rejected') {
          const pErr = projectsResult.reason;
          if (pErr?.name !== 'AbortError') {
            throw pErr;
          }
          return;
        }

        const projectsRes = projectsResult.value;
        const list = Array.isArray(projectsRes?.data) ? projectsRes.data : [];
        setProjects(list);
        setSelectedProjectId((prev) => {
          if (prev === GENERAL_SCOPE) return GENERAL_SCOPE;
          if (prev && list.some((p) => String(p.id) === String(prev))) {
            return prev;
          }
          return list.length > 0 ? String(list[0].id) : GENERAL_SCOPE;
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          setInitError(err.message || 'Unable to load AI Copilot workspace.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingInit(false);
        }
      }
    }

    loadInitial();
    return () => controller.abort();
  }, [initReloadToken]);

  // Persist active workspace scope and active conversation ID across refresh
  useEffect(() => {
    if (!selectedProjectId) return;
    try {
      window.sessionStorage.setItem(STORAGE_SCOPE_KEY, selectedProjectId);
    } catch {
      // ignore storage quota errors
    }
  }, [selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId || !activeConversationId) return;
    try {
      window.sessionStorage.setItem(
        `${STORAGE_CONV_PREFIX}${selectedProjectId}`,
        String(activeConversationId)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [selectedProjectId, activeConversationId]);

  // Load General AI or Project-scoped resources & conversations
  useEffect(() => {
    if (!selectedProjectId) {
      setUploads([]);
      setSelectedUploadId('');
      setFindings([]);
      setSelectedFindingId('');
      setConversations([]);
      setActiveConversationId(null);
      setMessages([]);
      return undefined;
    }

    const controller = new AbortController();

    async function loadProjectResources() {
      setErrorMsg(null);
      try {
        if (selectedProjectId === GENERAL_SCOPE) {
          setUploads([]);
          setSelectedUploadId('');
          setFindings([]);
          setSelectedFindingId('');
          setMode((prev) => (prev === 'project_qa' ? 'general_chat' : prev));

          const convsRes = await fetchGeneralConversations(controller.signal);
          if (controller.signal.aborted) return;

          const convList = Array.isArray(convsRes?.data) ? convsRes.data : [];
          setConversations(convList);
          const storedId = readStoredConvId(GENERAL_SCOPE);
          const matchedStored = convList.find((c) => c.id === storedId);
          setActiveConversationId(
            matchedStored ? matchedStored.id : convList[0] ? convList[0].id : null
          );
          return;
        }

        const [uploadsResult, runsResult, convsResult] =
          await Promise.allSettled([
            fetchProjectUploads(selectedProjectId, controller.signal),
            fetchProjectAnalysisRuns(selectedProjectId, controller.signal),
            fetchProjectConversations(selectedProjectId, controller.signal),
          ]);

        if (controller.signal.aborted) return;

        const resourceErrors = [];

        const uploadsRes =
          uploadsResult.status === 'fulfilled' ? uploadsResult.value : null;
        if (
          uploadsResult.status === 'rejected' &&
          uploadsResult.reason?.name !== 'AbortError'
        ) {
          resourceErrors.push(
            `Uploads: ${uploadsResult.reason?.message || 'Request failed.'}`
          );
        }

        const runsRes =
          runsResult.status === 'fulfilled' ? runsResult.value : null;
        if (
          runsResult.status === 'rejected' &&
          runsResult.reason?.name !== 'AbortError'
        ) {
          resourceErrors.push(
            `Analysis runs: ${runsResult.reason?.message || 'Request failed.'}`
          );
        }

        const convsRes =
          convsResult.status === 'fulfilled' ? convsResult.value : null;
        if (
          convsResult.status === 'rejected' &&
          convsResult.reason?.name !== 'AbortError'
        ) {
          resourceErrors.push(
            `Conversations: ${convsResult.reason?.message || 'Request failed.'}`
          );
        }

        const uploadList = Array.isArray(uploadsRes?.data)
          ? uploadsRes.data
          : [];
        setUploads(uploadList);
        setSelectedUploadId(uploadList[0] ? String(uploadList[0].id) : '');
        if (uploadList.length === 0) {
          setMode((prev) => (prev === 'project_qa' ? 'general_chat' : prev));
        }

        const runList = Array.isArray(runsRes?.data) ? runsRes.data : [];
        const latestCompleted = runList.find((r) => r.status === 'completed');
        if (latestCompleted) {
          try {
            const findingsRes = await fetchAnalysisFindings(
              latestCompleted.id,
              {},
              controller.signal
            );
            const fList = Array.isArray(findingsRes?.data)
              ? findingsRes.data
              : [];
            setFindings(fList);
            setSelectedFindingId(fList[0] ? String(fList[0].id) : '');
          } catch (fErr) {
            setFindings([]);
            setSelectedFindingId('');
            if (fErr?.name !== 'AbortError') {
              resourceErrors.push(
                `Semgrep findings: ${fErr?.message || 'Request failed.'}`
              );
            }
          }
        } else {
          setFindings([]);
          setSelectedFindingId('');
        }

        const convList = Array.isArray(convsRes?.data) ? convsRes.data : [];
        setConversations(convList);
        const storedId = readStoredConvId(selectedProjectId);
        const matchedStored = convList.find((c) => c.id === storedId);
        setActiveConversationId(
          matchedStored ? matchedStored.id : convList[0] ? convList[0].id : null
        );

        if (resourceErrors.length > 0) {
          setErrorMsg(resourceErrors.join(' | '));
        }
      } catch (err) {
        if (err.name !== 'AbortError') {
          setErrorMsg(err.message || 'Unable to load Copilot workspace data.');
        }
      }
    }

    loadProjectResources();
    return () => controller.abort();
  }, [selectedProjectId]);

  // Load messages when activeConversationId changes
  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      return undefined;
    }

    if (skipNextFetchConvIdRef.current === activeConversationId) {
      skipNextFetchConvIdRef.current = null;
      return undefined;
    }

    const controller = new AbortController();

    async function loadMessages() {
      setLoadingMessages(true);
      try {
        const res = await fetchConversationMessages(
          activeConversationId,
          controller.signal
        );
        setMessages(Array.isArray(res?.data) ? res.data : []);
      } catch (err) {
        if (err.name !== 'AbortError') {
          setErrorMsg(err.message || 'Unable to load conversation messages.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingMessages(false);
        }
      }
    }

    loadMessages();
    return () => controller.abort();
  }, [activeConversationId]);

  const isGeneralScope = selectedProjectId === GENERAL_SCOPE;
  const selectedProject = isGeneralScope
    ? null
    : projects.find((p) => String(p.id) === String(selectedProjectId)) || null;
  const selectedUpload = isGeneralScope
    ? null
    : uploads.find((u) => String(u.id) === String(selectedUploadId)) || null;
  const hasProjectUpload = !isGeneralScope && Boolean(selectedUpload);
  const projectQaMissingContext = mode === 'project_qa' && !hasProjectUpload;
  const hasConsented = Boolean(consentedProjects[selectedProjectId]);
  const providerReady = Boolean(copilotHealth?.available);
  const currentModeObj =
    AI_MODES.find((m) => m.id === mode) || AI_MODES[0];

  const handleConfirmConsent = () => {
    if (!selectedProjectId) return;
    const next = {
      ...consentedProjects,
      [selectedProjectId]: true,
    };
    setConsentedProjects(next);
    setErrorMsg(null);
    try {
      window.sessionStorage.setItem(STORAGE_CONSENT_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const handleSwitchToGeneralAi = () => {
    setSelectedProjectId(GENERAL_SCOPE);
    setMode('general_chat');
    setErrorMsg(null);
  };

  const handleCreateConversation = async (skipInitialFetch = false) => {
    if (!selectedProjectId || creatingConv) return null;
    setCreatingConv(true);
    setErrorMsg(null);
    try {
      const res =
        selectedProjectId === GENERAL_SCOPE
          ? await createGeneralConversation('New Conversation')
          : await createProjectConversation(
              selectedProjectId,
              'New Conversation'
            );
      const conv = res?.data;
      if (conv) {
        if (skipInitialFetch) {
          skipNextFetchConvIdRef.current = conv.id;
        }
        setConversations((prev) => [{ ...conv, message_count: 0 }, ...prev]);
        setActiveConversationId(conv.id);
        setMessages([]);
      }
      return conv;
    } catch (err) {
      setErrorMsg(err.message || 'Unable to create conversation.');
      return null;
    } finally {
      setCreatingConv(false);
    }
  };

  const handleDeleteConversation = async (convId, event) => {
    event.stopPropagation();
    setErrorMsg(null);
    try {
      await deleteCopilotConversation(convId);
      const remaining = conversations.filter((c) => c.id !== convId);
      setConversations(remaining);
      if (activeConversationId === convId) {
        setActiveConversationId(remaining[0] ? remaining[0].id : null);
      }
      onNotify?.({
        variant: 'success',
        title: 'Conversation Deleted',
        message: 'Conversation and its messages were removed from PostgreSQL.',
      });
    } catch (err) {
      setErrorMsg(err.message || 'Unable to delete conversation.');
    }
  };

  const handleSend = async (event) => {
    if (event?.preventDefault) {
      event.preventDefault();
    }
    if (sending) return;

    setErrorMsg(null);
    if (!selectedProjectId) {
      setErrorMsg('Please select General AI or a project workspace first.');
      return;
    }
    if (!providerReady) {
      setErrorMsg(
        healthError ||
          'External AI provider is not configured or unavailable. Check server/.env and retry.'
      );
      return;
    }
    const trimmedMessage = messageInput.trim();
    if (!trimmedMessage) {
      setErrorMsg('Please enter a message before sending.');
      return;
    }
    if (trimmedMessage.length > 8000) {
      setErrorMsg('Message must be 8000 characters or fewer.');
      return;
    }
    if (projectQaMissingContext) {
      setErrorMsg(
        isGeneralScope
          ? 'Ask Project mode requires selecting a project with an uploaded codebase. Switch to General AI or select a project with a ZIP upload.'
          : 'This project has no uploaded codebase ZIP archive yet. Upload a codebase in Code Intelligence or switch to General AI.'
      );
      return;
    }
    if (!hasConsented) {
      setErrorMsg(
        'Please click "I Understand & Consent" in the External AI Context & Privacy Notice above before sending.'
      );
      return;
    }

    setSending(true);
    try {
      let targetConversationId = activeConversationId;
      if (!targetConversationId) {
        const created = await handleCreateConversation(true);
        if (!created) return;
        targetConversationId = created.id;
      }

      const payload = {
        mode,
        message: trimmedMessage,
        ...(!isGeneralScope && selectedUploadId
          ? { upload_id: Number(selectedUploadId) }
          : {}),
        ...(selectedCodeInput.trim()
          ? { selected_code: selectedCodeInput }
          : {}),
        ...(!isGeneralScope &&
        (mode === 'explain_bug' || mode === 'suggest_fix') &&
        selectedFindingId
          ? { finding_id: Number(selectedFindingId) }
          : {}),
      };

      const res = await sendCopilotMessage(targetConversationId, payload);
      const data = res?.data;

      if (data?.userMessage && data?.assistantMessage) {
        setMessages((prev) => [...prev, data.userMessage, data.assistantMessage]);
      }
      if (data?.conversation) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === data.conversation.id
              ? {
                  ...data.conversation,
                  message_count: (c.message_count || 0) + 2,
                }
              : c
          )
        );
      }
      setMessageInput('');
    } catch (err) {
      setErrorMsg(
        err.message || 'AI Copilot could not complete the request.'
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Bar: Copilot Branding, Selected Project/Upload, Model Status */}
      <section className="ff-hero-surface relative overflow-hidden rounded-2xl p-6 sm:p-7">
        <div
          aria-hidden="true"
          className="ff-grid-overlay pointer-events-none absolute inset-0 opacity-45"
        />

        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-2 rounded-full border border-violet-400/30 bg-violet-500/15 px-3 py-1 text-[11px] font-medium text-violet-200">
                <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                ForgeFlow AI Copilot
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  loadingInit
                    ? 'border-slate-700 bg-slate-800/70 text-slate-300'
                    : providerReady
                      ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                      : healthError || initError
                        ? 'border-rose-400/30 bg-rose-500/12 text-rose-200'
                        : 'border-amber-400/30 bg-amber-500/12 text-amber-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    loadingInit
                      ? 'bg-slate-400'
                      : providerReady
                        ? 'bg-emerald-400'
                        : healthError || initError
                          ? 'bg-rose-400'
                          : 'bg-amber-400'
                  }`}
                />
                {loadingInit
                  ? 'Checking Provider...'
                  : providerReady
                    ? `Model Ready: ${copilotHealth.model}`
                    : healthError || initError
                      ? 'Backend Unavailable'
                      : 'Provider Not Configured'}
              </span>
            </div>

            <h2 className="mt-3 text-xl font-bold tracking-tight text-white sm:text-2xl">
              AI Developer Assistant
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300/90 sm:text-sm">
              Context-grounded codebase Q&A, Semgrep bug explanations, safer fix
              suggestions, unit test generation, and documentation.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:min-w-[340px]">
            <div className="rounded-xl border border-slate-800/80 bg-[#080e1e]/80 px-3.5 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                Workspace Context
              </p>
              <p className="mt-1 truncate text-xs font-semibold text-slate-100">
                {isGeneralScope
                  ? 'General AI (No Project)'
                  : selectedProject
                    ? selectedProject.name
                    : 'None selected'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#080e1e]/80 px-3.5 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                Selected Codebase
              </p>
              <select
                aria-label="Select uploaded codebase"
                value={selectedUploadId}
                disabled={isGeneralScope || uploads.length === 0 || sending}
                onChange={(e) => setSelectedUploadId(e.target.value)}
                className="mt-0.5 w-full bg-transparent text-xs font-medium text-cyan-200 focus:outline-none disabled:text-slate-500"
              >
                {isGeneralScope ? (
                  <option value="" className="bg-[#080d1a]">
                    Not required in General AI
                  </option>
                ) : uploads.length === 0 ? (
                  <option value="" className="bg-[#080d1a]">
                    No ZIP upload yet
                  </option>
                ) : (
                  uploads.map((up) => (
                    <option
                      key={up.id}
                      value={String(up.id)}
                      className="bg-[#080d1a]"
                    >
                      {up.original_filename} ({up.supported_files} files)
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* Provider Health Check Failure Notice (distinct from missing config) */}
      {!loadingInit && !initError && healthError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3.5 text-xs text-rose-100"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-300"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-rose-200">
                Unable to Verify AI Provider Status
              </p>
              <p className="mt-0.5 leading-relaxed text-rose-100/85">
                {healthError} You can still browse existing conversations,
                uploads, and privacy controls.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setInitReloadToken((n) => n + 1)}
            className="shrink-0 rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25"
          >
            Retry
          </button>
        </div>
      )}

      {/* Provider Configuration Notice ONLY when backend genuinely reports unconfigured */}
      {!loadingInit &&
        !initError &&
        !healthError &&
        copilotHealth &&
        !providerReady && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-950/35 px-4 py-3.5 text-xs text-amber-100"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold text-amber-200">
              External LLM Provider Not Configured
            </p>
            <p className="mt-0.5 leading-relaxed text-amber-100/85">
              {copilotHealth?.configurationIssue ? (
                <>
                  {copilotHealth.configurationIssue} Update{' '}
                  <code className="font-mono">server/.env</code> and restart the
                  backend.
                </>
              ) : (
                <>
                  Set <code className="font-mono">AI_BASE_URL</code>,{' '}
                  <code className="font-mono">AI_API_KEY</code>, and{' '}
                  <code className="font-mono">AI_MODEL</code> in{' '}
                  <code className="font-mono">server/.env</code> and restart the
                  backend to enable live AI completions.
                </>
              )}{' '}
              You can still browse conversations, uploads, and privacy controls.
            </p>
          </div>
        </div>
      )}

      {loadingInit ? (
        <div className="ff-glass-card flex flex-col items-center justify-center rounded-2xl py-16 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
          <p className="mt-3 text-sm font-medium text-slate-200">
            Loading AI Copilot workspace...
          </p>
        </div>
      ) : initError ? (
        <div
          role="alert"
          className="ff-glass-card flex flex-col items-center justify-center rounded-2xl border-rose-500/30 px-6 py-12 text-center"
        >
          <AlertCircle className="h-7 w-7 text-rose-400" />
          <p className="mt-3 text-sm font-semibold text-slate-100">
            Unable to Load AI Copilot Workspace
          </p>
          <p className="mt-1 text-xs text-slate-400">{initError}</p>
          <button
            type="button"
            onClick={() => setInitReloadToken((n) => n + 1)}
            className="ff-gradient-btn mt-4 rounded-xl px-4 py-2 text-xs font-medium text-white"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Panel: General AI / Project Selector + Conversations */}
          <aside className="ff-glass-card flex flex-col rounded-2xl p-4 sm:p-5 lg:col-span-4">
            <div className="space-y-3 border-b border-slate-800/80 pb-4">
              <div>
                <label
                  htmlFor="copilot-project-select"
                  className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                >
                  Workspace Context
                </label>
                <select
                  id="copilot-project-select"
                  value={selectedProjectId || GENERAL_SCOPE}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-800 bg-[#080d1a]/90 px-3 text-xs font-medium text-slate-100 focus:border-blue-500/60 focus:outline-none"
                >
                  <option value={GENERAL_SCOPE}>
                    General AI (No Project Required)
                  </option>
                  {projects.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      Project: {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={creatingConv}
                onClick={() => handleCreateConversation(false)}
                className="ff-gradient-btn inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-medium text-white disabled:opacity-60"
              >
                {creatingConv ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>New Conversation</span>
              </button>
            </div>

            <div className="mt-4 flex-1 space-y-2 overflow-y-auto">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Recent Conversations
              </p>

              {conversations.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-800 bg-[#080d1a]/60 px-3.5 py-6 text-center text-xs text-slate-400">
                  {isGeneralScope
                    ? 'No General AI conversations yet.'
                    : 'No conversations yet for this project.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {conversations.map((conv) => {
                    const isActive = conv.id === activeConversationId;
                    return (
                      <div
                        key={conv.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setActiveConversationId(conv.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            setActiveConversationId(conv.id);
                          }
                        }}
                        className={`group flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 transition-all ${
                          isActive
                            ? 'border-blue-400/45 bg-blue-500/12'
                            : 'border-slate-800/80 bg-[#080d1a]/70 hover:border-slate-700 hover:bg-[#0d1527]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-slate-100">
                            {conv.title}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-400">
                            {conv.message_count ?? 0} messages ·{' '}
                            {formatProjectDateTime(conv.updated_at)}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => handleDeleteConversation(conv.id, e)}
                          aria-label={`Delete conversation ${conv.title}`}
                          className="rounded-lg p-1 text-slate-500 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* Main Section: Mode Selector, Privacy Consent, Messages, Prompt Input */}
          <div className="flex flex-col gap-5 lg:col-span-8">
            {/* Explicit Privacy Consent Gate */}
            <div
              className={`rounded-2xl border p-4 text-xs ${
                hasConsented
                  ? 'border-emerald-500/25 bg-emerald-950/20'
                  : 'border-blue-500/35 bg-gradient-to-r from-blue-950/55 via-indigo-950/45 to-violet-950/55'
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      hasConsented ? 'text-emerald-300' : 'text-cyan-300'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-medium text-slate-100">
                      External AI Context & Privacy Notice
                    </p>
                    <p className="mt-0.5 leading-relaxed text-slate-300">
                      Your question and selected code context will be sent to
                      the configured external AI provider to generate a
                      response. Review the provider&apos;s privacy policy and do
                      not submit secrets or credentials.
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      ForgeFlow sends only bounded retrieved snippets (with
                      basic secret redaction) and persists conversation messages
                      and referenced filenames in PostgreSQL.
                    </p>
                  </div>
                </div>

                {hasConsented ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-medium text-emerald-200">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Confirmed
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleConfirmConsent}
                    className="ff-gradient-btn shrink-0 rounded-xl px-4 py-2 text-xs font-medium text-white"
                  >
                    I Understand &amp; Consent
                  </button>
                )}
              </div>
            </div>

            {/* Mode Selector & Quick Prompts */}
            <div className="ff-glass-card space-y-4 rounded-2xl p-4 sm:p-5">
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  AI Copilot Mode
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {AI_MODES.map((item) => {
                    const Icon = item.icon;
                    const active = mode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setMode(item.id)}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-all ${
                          active
                            ? 'border-blue-400/40 bg-gradient-to-r from-blue-600/85 to-violet-600/85 text-white shadow-[0_4px_14px_-4px_rgba(79,70,229,0.55)]'
                            : 'border-slate-800 bg-[#080d1a]/80 text-slate-300 hover:border-slate-700 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Semgrep Finding selector for Bug Explanation / Fix Suggestions */}
              {!isGeneralScope && (mode === 'explain_bug' || mode === 'suggest_fix') && (
                <div>
                  <label
                    htmlFor="copilot-finding-select"
                    className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                  >
                    Semgrep Finding Context (Optional)
                  </label>
                  <select
                    id="copilot-finding-select"
                    value={selectedFindingId}
                    onChange={(e) => setSelectedFindingId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-800 bg-[#080d1a]/90 px-3 text-xs text-slate-200 focus:border-blue-500/60 focus:outline-none"
                  >
                    {findings.length === 0 ? (
                      <option value="">
                        No completed Semgrep findings for this project
                      </option>
                    ) : (
                      <>
                        <option value="">No specific finding selected</option>
                        {findings.map((f) => (
                          <option key={f.id} value={String(f.id)}>
                            [{f.severity}] {f.title} — {f.file_path}:
                            {f.start_line}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </div>
              )}

              {/* Quick Prompts */}
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Prompts
                </p>
                <div className="flex flex-wrap gap-2">
                  {(isGeneralScope || !hasProjectUpload
                    ? GENERAL_QUICK_PROMPTS
                    : [...PROJECT_QUICK_PROMPTS, ...GENERAL_QUICK_PROMPTS.slice(0, 2)]
                  ).map((qp) => (
                    <button
                      key={qp.label}
                      type="button"
                      onClick={() => {
                        setMode(qp.mode);
                        setMessageInput(qp.message);
                        setErrorMsg(null);
                      }}
                      className="rounded-lg border border-slate-800 bg-[#080d1a]/85 px-2.5 py-1.5 text-[11px] text-slate-300 transition-colors hover:border-blue-400/40 hover:text-cyan-200"
                    >
                      {qp.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Conversation Messages Area */}
            <div className="ff-glass-card flex min-h-[300px] flex-col justify-between rounded-2xl p-4 sm:p-5">
              <div className="space-y-4">
                {projectQaMissingContext ? (
                  <div
                    role="status"
                    className="flex flex-col gap-3 rounded-xl border border-amber-500/35 bg-amber-950/30 px-4 py-3.5 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="font-semibold text-amber-200">
                        Project Upload Required for Ask Project Mode
                      </p>
                      <p className="mt-0.5 leading-relaxed text-amber-100/85">
                        {isGeneralScope
                          ? 'Ask Project retrieves source files from a project with an uploaded ZIP codebase. Select a project with an upload or switch to General AI.'
                          : 'This project has no uploaded ZIP codebase yet. Upload a ZIP archive in Code Intelligence first, or switch to General AI for general questions.'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleSwitchToGeneralAi}
                        className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30"
                      >
                        Switch to General AI
                      </button>
                      {!isGeneralScope && onNavigateProjects && (
                        <button
                          type="button"
                          onClick={onNavigateProjects}
                          className="rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-600"
                        >
                          Go to Projects
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  !isGeneralScope &&
                  !selectedUpload && (
                    <div className="rounded-xl border border-slate-800/80 bg-[#080d1a]/75 px-4 py-3 text-xs text-slate-400">
                      <span className="font-medium text-slate-200">
                        General / Snippet Assistance Active:
                      </span>{' '}
                      No codebase ZIP is uploaded for this project yet. You can ask general programming questions, attach a snippet below, or upload a ZIP in Code Intelligence for project-wide retrieval.
                    </div>
                  )
                )}

                {loadingMessages ? (
                  <div className="flex flex-col items-center justify-center py-12">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                    <p className="mt-2 text-xs text-slate-400">
                      Loading conversation...
                    </p>
                  </div>
                ) : messages.length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    badge={`Mode: ${currentModeObj.label}`}
                    title="Welcome to ForgeFlow AI Copilot"
                    description={
                      activeConversationId
                        ? 'This conversation is ready. Enter a question or choose a Quick Prompt below.'
                        : 'Select a mode and send a question below to start a new project-aware conversation.'
                    }
                  />
                ) : (
                  <div className="space-y-4">
                    {messages.map((msg) => {
                      const modeMeta = AI_MODES.find((m) => m.id === msg.mode);
                      return (
                        <CopilotMessageView
                          key={msg.id}
                          message={msg}
                          modeLabel={modeMeta?.label || msg.mode}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Message Composer */}
              <form
                onSubmit={handleSend}
                className="mt-5 space-y-3 border-t border-slate-800/80 pt-4"
              >
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    Active Mode:{' '}
                    <strong className="text-cyan-200">
                      {currentModeObj.label}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCodeSnippetBox((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-300 hover:text-cyan-200"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    {showCodeSnippetBox
                      ? 'Hide Code Snippet Input'
                      : 'Attach Code Snippet (Optional)'}
                  </button>
                </div>

                {showCodeSnippetBox && (
                  <textarea
                    rows={4}
                    value={selectedCodeInput}
                    onChange={(e) => setSelectedCodeInput(e.target.value)}
                    placeholder="Optional: paste a specific code snippet for explanation, fix suggestions, unit tests, or documentation..."
                    className="w-full rounded-xl border border-slate-800 bg-[#060b16] p-3 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                  />
                )}

                <textarea
                  rows={3}
                  value={messageInput}
                  onChange={(e) => setMessageInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.shiftKey &&
                      !e.nativeEvent?.isComposing
                    ) {
                      e.preventDefault();
                      handleSend(e);
                    }
                  }}
                  placeholder={`Ask ForgeFlow AI Copilot (${currentModeObj.label})... Press Enter to send, Shift+Enter for new line.`}
                  aria-label="AI Copilot message"
                  className="w-full rounded-xl border border-slate-800/90 bg-[#080d1a]/90 p-3.5 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
                />

                {!hasConsented && (
                  <p className="text-[11px] text-amber-200/90">
                    Privacy notice pending: click{' '}
                    <strong className="font-semibold">
                      I Understand &amp; Consent
                    </strong>{' '}
                    above before sending.
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500">
                    Suggestions only — uploaded files are never modified
                    automatically.
                  </span>

                  <button
                    type="submit"
                    disabled={sending || !providerReady || !messageInput.trim()}
                    className="ff-gradient-btn inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {sending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{sending ? 'Generating...' : 'Send'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
