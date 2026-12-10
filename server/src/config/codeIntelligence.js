import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const STORAGE_ROOT = path.resolve(__dirname, '../../storage/uploads');
export const TEMP_UPLOAD_DIR = path.resolve(__dirname, '../../tmp/uploads');

export const UPLOAD_LIMITS = {
  maxArchiveBytes: 25 * 1024 * 1024, // 25 MB
  maxTotalExtractedBytes: 150 * 1024 * 1024, // 150 MB
  maxSingleFileBytes: 5 * 1024 * 1024, // 5 MB
  maxArchiveEntries: 2000,
};

export const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'out',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  'target',
  'bin',
  'obj',
  'vendor',
]);

// Programming language extensions (source code)
export const PROGRAMMING_LANGUAGE_EXTENSIONS = {
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.py': 'Python',
  '.java': 'Java',
  '.c': 'C',
  '.h': 'C',
  '.cpp': 'C++',
  '.cc': 'C++',
  '.cxx': 'C++',
  '.hpp': 'C++',
  '.hh': 'C++',
  '.cs': 'C#',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.css': 'CSS',
  '.scss': 'CSS',
  '.php': 'PHP',
  '.go': 'Go',
  '.rb': 'Ruby',
  '.rs': 'Rust',
};

// Configuration extensions extracted for project context & analysis
export const CONFIG_FILE_EXTENSIONS = new Set(['.json', '.yml', '.yaml']);

export const ALLOWED_EXTENSIONS = new Set([
  ...Object.keys(PROGRAMMING_LANGUAGE_EXTENSIONS),
  ...CONFIG_FILE_EXTENSIONS,
]);

export const SEMGREP_CONFIG = {
  ruleset: process.env.SEMGREP_CONFIG || 'p/security-audit',
  timeoutMs: Number(process.env.SEMGREP_TIMEOUT_MS) || 120000,
  maxOutputBytes: 20 * 1024 * 1024, // 20 MB
  executableOverride: process.env.SEMGREP_BIN || '',
};
