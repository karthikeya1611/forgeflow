import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const MAX_REQUEST_CHARS = 36000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const PRINTABLE_ASCII_KEY_REGEX = /^[\x21-\x7E]{6,}$/;
const RETRYABLE_UPSTREAM_STATUSES = new Set([502, 503, 504]);
const RETRYABLE_CAUSE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNABORTED',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidHttpUrl(value) {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidApiKey(value) {
  return typeof value === 'string' && PRINTABLE_ASCII_KEY_REGEX.test(value);
}

function buildCompletionsEndpoint(baseUrl) {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

function sanitizeProviderMessage(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\b(AIza[0-9A-Za-z\-_]{10,}|sk-[A-Za-z0-9_-]{10,})\b/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

export function getAiProviderStatus(config = env.ai) {
  const provider = config.provider || 'openai_compatible';
  const hasUrl = isValidHttpUrl(config.baseUrl);
  const hasRawKey = Boolean(config.apiKey);
  const hasValidKey = isValidApiKey(config.apiKey);
  const hasModel = Boolean(config.model);
  const configured = hasUrl && hasValidKey && hasModel;

  let configurationIssue = null;
  if (!hasUrl) {
    configurationIssue = 'AI_BASE_URL is missing or not a valid http/https URL.';
  } else if (!hasRawKey) {
    configurationIssue = 'AI_API_KEY is not set in server/.env.';
  } else if (!hasValidKey) {
    configurationIssue =
      'AI_API_KEY in server/.env contains invalid, placeholder, or non-ASCII characters.';
  } else if (!hasModel) {
    configurationIssue = 'AI_MODEL is not set in server/.env.';
  }

  return {
    configured,
    available: configured,
    provider,
    model: hasModel ? config.model : null,
    ...(configurationIssue ? { configurationIssue } : {}),
  };
}

export async function sendChatCompletion({
  messages,
  maxTokens = 4096,
  temperature = 0.2,
  config = env.ai,
  fetchImpl = fetch,
}) {
  const status = getAiProviderStatus(config);
  if (!status.configured) {
    console.error(
      `[AI Provider][Application Config] Configuration check failed: ${status.configurationIssue}`
    );
    throw new AppError(
      status.configurationIssue ||
        'External AI provider is not configured. Set AI_BASE_URL, AI_API_KEY, and AI_MODEL in server/.env.',
      503
    );
  }

  if (!Array.isArray(messages) || messages.length === 0) {
    throw new AppError('Chat completion messages are required.', 400);
  }

  const totalChars = messages.reduce(
    (sum, msg) => sum + String(msg?.content || '').length,
    0
  );
  if (totalChars > MAX_REQUEST_CHARS) {
    throw new AppError(
      'AI request exceeds maximum allowed prompt context size.',
      400
    );
  }

  const endpoint = buildCompletionsEndpoint(config.baseUrl);
  const timeoutMs = Math.min(
    120000,
    Math.max(5000, Number(config.timeoutMs) || 90000)
  );
  const maxRetries = Math.min(
    2,
    Math.max(0, Number(config.retryAttempts ?? 0) || 0)
  );
  const startedAt = Date.now();

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const elapsedMs = Date.now() - startedAt;
    const remainingMs = timeoutMs - elapsedMs;
    if (remainingMs < 1500 && attempt > 0) {
      break;
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.max(1000, remainingMs)
    );

    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages,
          max_tokens: maxTokens,
          temperature,
        }),
      });
    } catch (err) {
      clearTimeout(timer);
      const causeCode = err?.cause?.code || err?.code || '';
      const causeMsg = sanitizeProviderMessage(err?.cause?.message || err?.message || '');
      console.error(
        `[AI Provider][Upstream Network] Attempt ${attempt + 1}/${maxRetries + 1} failed for ${endpoint}: ${err?.name || 'Error'} ${causeCode} ${causeMsg}`
      );

      if (err.name === 'AbortError') {
        throw new AppError(
          'Upstream AI provider timed out before returning a response.',
          504
        );
      }
      if (causeCode === 'UND_ERR_INVALID_ARG') {
        throw new AppError(
          'Invalid AI provider URL or API key header format in server/.env.',
          503
        );
      }
      if (causeCode === 'ENOTFOUND' || causeCode === 'EAI_AGAIN') {
        throw new AppError(
          'Unable to resolve external AI provider hostname. Check AI_BASE_URL and internet access.',
          502
        );
      }
      if (attempt < maxRetries && RETRYABLE_CAUSE_CODES.has(causeCode)) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      throw new AppError(
        'Unable to reach the configured external AI provider.',
        502
      );
    } finally {
      clearTimeout(timer);
    }

    const rawText = await response.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new AppError(
        'Upstream AI provider response exceeded maximum allowed size.',
        502
      );
    }

    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const rawErrMsg =
        parsed?.error?.message ||
        (Array.isArray(parsed) ? parsed[0]?.error?.message : '') ||
        rawText;
      const providerMessage = sanitizeProviderMessage(rawErrMsg);

      console.error(
        `[AI Provider][Upstream HTTP ${response.status}] Attempt ${attempt + 1}/${maxRetries + 1} from ${endpoint} (model=${config.model}): ${providerMessage || 'no error body'}`
      );

      if (
        attempt < maxRetries &&
        RETRYABLE_UPSTREAM_STATUSES.has(response.status) &&
        timeoutMs - (Date.now() - startedAt) > 5000
      ) {
        await sleep(900 * (attempt + 1));
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        throw new AppError(
          `Upstream AI provider rejected credentials (HTTP ${response.status}). Verify AI_API_KEY in server/.env.`,
          502
        );
      }
      if (response.status === 429) {
        throw new AppError(
          providerMessage
            ? `Upstream AI provider rate limit or quota exceeded: ${providerMessage}`
            : 'Upstream AI provider rate limit or quota exceeded. Please wait before sending another request.',
          429
        );
      }
      if (
        response.status === 404 ||
        (response.status === 400 && /model/i.test(providerMessage))
      ) {
        throw new AppError(
          `Configured AI model "${config.model}" was rejected by the upstream provider: ${providerMessage || `HTTP ${response.status}`}`,
          502
        );
      }
      if (response.status === 503) {
        throw new AppError(
          providerMessage
            ? `Upstream AI provider is temporarily overloaded (HTTP 503): ${providerMessage}`
            : `Upstream AI provider is temporarily unavailable (HTTP 503) for model "${config.model}".`,
          503
        );
      }
      if (response.status >= 500) {
        throw new AppError(
          `External AI provider is temporarily unavailable (HTTP ${response.status}).`,
          502
        );
      }
      throw new AppError(
        providerMessage || `AI provider rejected request with HTTP ${response.status}.`,
        502
      );
    }

    const firstChoice = parsed?.choices?.[0];
    const assistantContent = firstChoice?.message?.content;
    if (typeof assistantContent !== 'string' || !assistantContent.trim()) {
      const finishReason = firstChoice?.finish_reason || 'unknown';
      console.error(
        `[AI Provider][Upstream Payload] Empty content (finish_reason=${finishReason}) from ${endpoint} (model=${config.model}).`
      );
      throw new AppError(
        finishReason === 'length'
          ? `Upstream AI model "${config.model}" exhausted its token budget before producing final output.`
          : 'AI provider returned an empty or unsupported completion response.',
        502
      );
    }

    return {
      content: assistantContent.trim(),
      model: String(parsed?.model || config.model),
      usage: parsed?.usage || null,
    };
  }

  throw new AppError(
    'Upstream AI provider did not return a completion within the allowed budget.',
    504
  );
}
