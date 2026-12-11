import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: envPath });

function stripSurroundingQuotes(value) {
  const trimmed = String(value || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseClientOrigins(rawValue) {
  const raw = String(rawValue || 'http://localhost:5173')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return raw.length > 0 ? raw : ['http://localhost:5173'];
}

function normalizeDatabaseUrl(rawValue) {
  let cleaned = stripSurroundingQuotes(rawValue)
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim();
  if (!cleaned) return '';

  // Handle pasted CLI snippets like `psql 'postgresql://...'` or `DATABASE_URL="postgresql://..."`
  const uriMatch = cleaned.match(/(?:postgres|postgresql):\/\/[^\s'"]+/i);
  if (uriMatch) {
    cleaned = uriMatch[0];
  }
  return cleaned;
}

const rawClientOriginEnv =
  process.env.CLIENT_ORIGIN || process.env.CLIENT_URL || '';
const renderExternalUrl = stripSurroundingQuotes(
  process.env.RENDER_EXTERNAL_URL
).replace(/\/+$/, '');
const parsedOrigins = parseClientOrigins(rawClientOriginEnv);
const clientOrigins = Array.from(
  new Set([
    ...parsedOrigins,
    ...(renderExternalUrl ? [renderExternalUrl] : []),
  ])
);
const databaseUrl = normalizeDatabaseUrl(process.env.DATABASE_URL);
const databaseSsl =
  stripSurroundingQuotes(process.env.DATABASE_SSL).toLowerCase() === 'true' ||
  /sslmode=(?:require|verify-ca|verify-full)/i.test(databaseUrl);

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  clientOrigin: clientOrigins[0],
  clientOrigins,
  hasExplicitClientOrigin: Boolean(rawClientOriginEnv.trim() || renderExternalUrl),
  databaseUrl,
  databaseSsl,
  mlPythonBin: process.env.ML_PYTHON_BIN || '',
  ai: {
    provider: stripSurroundingQuotes(
      process.env.AI_PROVIDER || 'openai_compatible'
    ),
    baseUrl: stripSurroundingQuotes(process.env.AI_BASE_URL),
    apiKey: stripSurroundingQuotes(process.env.AI_API_KEY).replace(
      /^bearer\s+/i,
      ''
    ),
    model: stripSurroundingQuotes(process.env.AI_MODEL),
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 90000,
    retryAttempts: Math.min(
      2,
      Math.max(0, Number(process.env.AI_RETRY_ATTEMPTS ?? 1) || 0)
    ),
  },
};
