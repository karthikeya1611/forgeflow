import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  IGNORED_DIRECTORIES,
  UPLOAD_LIMITS,
} from '../config/codeIntelligence.js';
import {
  isPathInsideRoot,
  resolveUploadDirectory,
} from './storageService.js';

export const RETRIEVAL_LIMITS = {
  maxChunks: 8,
  maxContextChars: 12000,
  maxLinesPerChunk: 75,
  chunkOverlapLines: 10,
  maxFilesToScan: 500,
};

const SENSITIVE_BASENAME_PATTERNS = [
  /^\.env(?:\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.kdbx$/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /secret/i,
  /credential/i,
  /password/i,
  /\.htpasswd$/i,
];

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'are',
  'with',
  'this',
  'that',
  'from',
  'what',
  'where',
  'which',
  'how',
  'does',
  'can',
  'you',
  'explain',
  'please',
  'about',
  'into',
  'code',
  'file',
  'files',
  'project',
  'function',
  'functions',
  'suggest',
  'generate',
  'make',
  'have',
  'been',
  'when',
  'your',
  'implemented',
  'handled',
  'located',
  'works',
  'work',
]);

const QUERY_SYNONYMS = {
  authentication: ['auth', 'authenticate', 'login', 'jwt', 'token'],
  authorization: ['auth', 'authorize', 'permission', 'role'],
  registration: ['register', 'signup', 'createuser'],
  database: ['db', 'pool', 'postgres', 'postgresql', 'sql', 'query'],
  postgresql: ['postgres', 'pg', 'pool', 'db'],
  configuration: ['config', 'env', 'settings'],
  validation: ['validate', 'validator', 'schema'],
};

const BOUNDARY_REGEX =
  /^(?:export\s+)?(?:async\s+)?(?:function\s+\w+|class\s+\w+|def\s+\w+|(?:public|private|protected|static)\s+[\w<>\[\]]+\s+\w+\s*\(|(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>|[\w*]+\s+\w+\s*\([^;]*\)\s*\{?)\s*$/;

export function isSensitiveFilename(fileName) {
  return SENSITIVE_BASENAME_PATTERNS.some((rx) => rx.test(fileName));
}

export function redactSecrets(text) {
  if (!text) return '';

  return String(text)
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      '[REDACTED_PRIVATE_KEY]'
    )
    .replace(
      /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z\-_]{20,}|AKIA[0-9A-Z]{16})\b/g,
      '[REDACTED_TOKEN]'
    )
    .replace(
      /((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/@]+:)([^@\s]+)(@)/gi,
      '$1[REDACTED_PASSWORD]$3'
    )
    .replace(
      /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
      '$1[REDACTED_BEARER_TOKEN]'
    )
    .replace(
      /((?:api[_-]?key|apikey|secret|password|passwd|access[_-]?token|auth[_-]?token|private[_-]?key)\s*[:=]\s*['"`]?)([^\s'"`,;]{4,})(['"`]?)/gi,
      '$1[REDACTED_SECRET]$3'
    );
}

export function extractQueryKeywords(queryText = '', extraText = '') {
  const combined = `${queryText} ${extraText}`;
  const rawTokens = combined.match(/[A-Za-z_][A-Za-z0-9_.-]{1,64}/g) || [];
  const tokenSet = new Set();

  for (const token of rawTokens) {
    const lower = token.toLowerCase();
    if (!STOP_WORDS.has(lower) && lower.length >= 2) {
      tokenSet.add(lower);
    }

    // Split camelCase and snake_case identifiers for broader lexical recall
    const parts = token
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/[_\-.\s]+/)
      .map((p) => p.toLowerCase())
      .filter((p) => p.length >= 2 && !STOP_WORDS.has(p));

    for (const part of parts) {
      tokenSet.add(part);
      if (QUERY_SYNONYMS[part]) {
        for (const syn of QUERY_SYNONYMS[part]) {
          tokenSet.add(syn);
        }
      }
    }
    if (QUERY_SYNONYMS[lower]) {
      for (const syn of QUERY_SYNONYMS[lower]) {
        tokenSet.add(syn);
      }
    }
  }

  return Array.from(tokenSet).slice(0, 30);
}

export function chunkSourceContent(filePath, content) {
  const lines = String(content).replace(/\r\n/g, '\n').split('\n');
  if (lines.length === 0) return [];

  const chunks = [];
  const maxLines = RETRIEVAL_LIMITS.maxLinesPerChunk;
  let startIdx = 0;

  while (startIdx < lines.length) {
    let endIdx = Math.min(lines.length, startIdx + maxLines);

    // Prefer splitting cleanly near a function/class boundary when file is large
    if (endIdx < lines.length) {
      for (let probe = endIdx; probe > startIdx + 20; probe -= 1) {
        const lineText = lines[probe - 1].trim();
        if (lineText === '' || BOUNDARY_REGEX.test(lineText)) {
          endIdx = probe;
          break;
        }
      }
    }

    const slice = lines.slice(startIdx, endIdx).join('\n');
    const redacted = redactSecrets(slice);
    if (redacted.trim()) {
      chunks.push({
        file_path: filePath,
        start_line: startIdx + 1,
        end_line: endIdx,
        content: redacted,
      });
    }

    if (endIdx >= lines.length) break;
    startIdx = Math.max(
      startIdx + 1,
      endIdx - RETRIEVAL_LIMITS.chunkOverlapLines
    );
  }

  return chunks;
}

function scoreChunk(chunk, keywords, isBroadQuestion) {
  const lowerPath = chunk.file_path.toLowerCase();
  const lowerText = chunk.content.toLowerCase();
  let score = 0;
  let matchedKeywords = 0;

  for (const kw of keywords) {
    let keywordHit = false;
    if (lowerPath.includes(kw)) {
      score += 8;
      keywordHit = true;
    }

    let idx = lowerText.indexOf(kw);
    let occurrences = 0;
    while (idx !== -1 && occurrences < 6) {
      occurrences += 1;
      idx = lowerText.indexOf(kw, idx + kw.length);
    }
    if (occurrences > 0) {
      score += 2 + Math.min(occurrences, 5);
      keywordHit = true;
    }

    if (keywordHit) matchedKeywords += 1;
  }

  if (isBroadQuestion && score === 0) {
    // Give modest architectural priority to entrypoints and core directories
    if (
      /(?:^|\/)(?:package\.json|app\.|index\.|main\.|server\.|routes\/|controllers\/|src\/)/i.test(
        chunk.file_path
      )
    ) {
      score += 1;
    }
  }

  return { score, matchedKeywords };
}

async function collectExtractedFiles(extractDir) {
  const collected = [];

  async function walk(currentDir) {
    if (collected.length >= RETRIEVAL_LIMITS.maxFilesToScan) return;

    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch (err) {
      if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') {
        return;
      }
      throw err;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (collected.length >= RETRIEVAL_LIMITS.maxFilesToScan) break;

      if (entry.isSymbolicLink()) continue;

      const fullPath = path.join(currentDir, entry.name);
      if (!isPathInsideRoot(fullPath, extractDir)) continue;

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        await walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (isSensitiveFilename(entry.name)) continue;

      const relPath = path.relative(extractDir, fullPath).replace(/\\/g, '/');
      collected.push({ fullPath, relativePath: relPath });
    }
  }

  await walk(extractDir);
  return collected;
}

export async function retrieveProjectContext({
  storageDirectory,
  query,
  extraContextText = '',
  preferredFilePath = '',
}) {
  const extractDir = resolveUploadDirectory(storageDirectory);
  const files = await collectExtractedFiles(extractDir);

  if (files.length === 0) {
    return {
      chunks: [],
      contextFiles: [],
      hasRelevantContext: false,
      totalFilesScanned: 0,
    };
  }

  const isBroadQuestion =
    /\b(architecture|overview|structure|summary|how does this project work|explain the project)\b/i.test(
      query || ''
    );
  const keywords = extractQueryKeywords(query, extraContextText);

  const candidateChunks = [];
  for (const file of files) {
    try {
      const info = await stat(file.fullPath);
      if (info.size > UPLOAD_LIMITS.maxSingleFileBytes || info.size === 0) {
        continue;
      }
      const rawContent = await readFile(file.fullPath, 'utf8');
      const fileChunks = chunkSourceContent(file.relativePath, rawContent);

      for (const chunk of fileChunks) {
        const { score, matchedKeywords } = scoreChunk(
          chunk,
          keywords,
          isBroadQuestion
        );
        const preferredBoost =
          preferredFilePath &&
          chunk.file_path.toLowerCase() === preferredFilePath.toLowerCase()
            ? 20
            : 0;

        candidateChunks.push({
          ...chunk,
          score: score + preferredBoost,
          matchedKeywords: matchedKeywords + (preferredBoost > 0 ? 1 : 0),
        });
      }
    } catch {
      // Skip unreadable/non-UTF8 files cleanly
    }
  }

  candidateChunks.sort(
    (a, b) =>
      b.score - a.score ||
      b.matchedKeywords - a.matchedKeywords ||
      a.file_path.localeCompare(b.file_path) ||
      a.start_line - b.start_line
  );

  const selected = [];
  let usedChars = 0;

  for (const chunk of candidateChunks) {
    if (selected.length >= RETRIEVAL_LIMITS.maxChunks) break;
    if (chunk.score <= 0) break;

    const headerLen = chunk.file_path.length + 40;
    const chunkLen = chunk.content.length + headerLen;

    if (usedChars + chunkLen > RETRIEVAL_LIMITS.maxContextChars) {
      const remaining = RETRIEVAL_LIMITS.maxContextChars - usedChars - headerLen;
      if (remaining > 250 && selected.length === 0) {
        selected.push({
          ...chunk,
          content: chunk.content.slice(0, remaining),
        });
        usedChars += remaining + headerLen;
      }
      break;
    }

    selected.push(chunk);
    usedChars += chunkLen;
  }

  const hasRelevantContext = selected.some(
    (item) => item.matchedKeywords > 0 || isBroadQuestion
  );

  const seenRanges = new Set();
  const contextFiles = [];
  for (const item of selected) {
    const key = `${item.file_path}:${item.start_line}-${item.end_line}`;
    if (!seenRanges.has(key)) {
      seenRanges.add(key);
      contextFiles.push({
        file_path: item.file_path,
        start_line: item.start_line,
        end_line: item.end_line,
      });
    }
  }

  return {
    chunks: selected,
    contextFiles,
    hasRelevantContext,
    totalFilesScanned: files.length,
  };
}
