import { AppError } from '../middleware/errorHandler.js';
import { parsePositiveIntId } from './codeIntelligenceValidator.js';

export const MAX_ML_CODE_CHARS = 100000;

const UNSUPPORTED_LANGUAGE_PATTERNS = [
  {
    name: 'JavaScript/TypeScript',
    regex:
      /(?:^|\n)\s*(?:import\s+.+\s+from\s+['"]|export\s+(?:default|const|function|class|interface|type)\b|const\s+\w+\s*=\s*require\s*\(|module\.exports\b|function\s+\w+\s*\([^)]*\)\s*\{|=>\s*\{|interface\s+\w+\s*\{)|console\.log\s*\(|===\s*|!==\s*/,
  },
  {
    name: 'Python',
    regex:
      /(?:^|\n)\s*(?:def\s+\w+\s*\([^)]*\)\s*(?:->\s*[^:]+)?\s*:|from\s+[A-Za-z0-9_.]+\s+import\s+|import\s+(?:os|sys|json|subprocess|pickle|yaml|hashlib|re|math|typing)\b|elif\s+.+:\s*(?:\n|$)|print\s*\([^)]*\)\s*(?:\n|$))/,
  },
  {
    name: 'Java',
    regex:
      /\b(?:public|private|protected)\s+(?:static\s+)?class\s+\w+|System\.out\.print(?:ln|f)?\s*\(|public\s+static\s+void\s+main\s*\(/,
  },
  {
    name: 'Go',
    regex: /(?:^|\n)\s*package\s+main\b|(?:^|\n)\s*func\s+\w+\s*\(/,
  },
  {
    name: 'Rust',
    regex: /(?:^|\n)\s*(?:pub\s+)?fn\s+\w+\s*\(|\blet\s+mut\b|println!\s*\(/,
  },
  {
    name: 'SQL',
    regex:
      /^\s*(?:SELECT\b[\s\S]+\bFROM\b|INSERT\s+INTO\b|CREATE\s+TABLE\b|UPDATE\s+\w+\s+SET\b)/i,
  },
  {
    name: 'HTML/XML',
    regex: /^\s*(?:<!DOCTYPE\s+html|<html\b|<head\b|<body\b|<div\b)/i,
  },
];

const CPP_INDICATOR_PATTERNS = [
  /#include\s*<(?:iostream|vector|string|memory|map|unordered_map|set|algorithm|array|sstream|fstream|stdexcept|utility)>/,
  /\bstd::/,
  /\bnamespace\s+[A-Za-z_]\w*/,
  /\busing\s+namespace\s+\w+\s*;/,
  /\bclass\s+[A-Za-z_]\w*\s*(?:[:{]|final\b)/,
  /\btemplate\s*</,
  /\bnullptr\b/,
  /\bconstexpr\b/,
  /\b(?:static|dynamic|reinterpret|const)_cast\s*</,
  /\bnew\s+[A-Za-z_]\w*(?:\s*\[|\s*\()/,
  /\bdelete(?:\s*\[\])?\s+[A-Za-z_]\w*/,
  /\btry\s*\{[\s\S]*\bcatch\s*\(/,
];

function stripCommentsAndStrings(code) {
  let out = '';
  let i = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let quote = null;

  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i += 1;
      }
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote || ch === '\n') {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ' ';
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function checkBalancedDelimiters(strippedCode) {
  const stack = [];
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const closing = new Set([')', '}', ']']);

  for (const ch of strippedCode) {
    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (closing.has(ch)) {
      if (stack.length === 0 || stack.pop() !== ch) {
        return false;
      }
    }
  }
  return stack.length === 0;
}

export function detectCodeLanguage(code) {
  for (const pattern of CPP_INDICATOR_PATTERNS) {
    if (pattern.test(code)) {
      return 'C++';
    }
  }
  return 'C';
}

export function validateMlPredictPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object.', 400);
  }

  const { code, project_id: rawProjectId } = body;

  if (typeof code !== 'string' || !code.trim()) {
    throw new AppError(
      'Field "code" is required and must be a non-empty C or C++ function snippet.',
      400
    );
  }

  if (code.length > MAX_ML_CODE_CHARS) {
    throw new AppError(
      `Code snippet exceeds maximum length of ${MAX_ML_CODE_CHARS} characters.`,
      400
    );
  }

  const normalizedCode = code.replace(/\r\n/g, '\n');

  for (const pattern of UNSUPPORTED_LANGUAGE_PATTERNS) {
    if (pattern.regex.test(normalizedCode)) {
      throw new AppError(
        `This ML risk predictor currently analyzes C and C++ functions only (${pattern.name} syntax detected). Use Semgrep static analysis for multi-language codebases.`,
        400
      );
    }
  }

  const trimmed = normalizedCode.trim();
  const stripped = stripCommentsAndStrings(normalizedCode);

  // Reject JSON objects passed instead of C/C++ code
  if (/^\s*\{[\s\S]*"[^"]+"\s*:[\s\S]*\}\s*$/.test(trimmed)) {
    throw new AppError(
      'JSON data is not valid C or C++ source code. Paste a C or C++ function instead.',
      400
    );
  }

  // Require at least minimal C/C++ syntactic markers (braces/parens/semicolons or preprocessor directive)
  const hasCStructure =
    (/[{}]/.test(stripped) || /;\s*$/m.test(stripped) || /^\s*#\s*(?:include|define|if)/m.test(stripped)) &&
    /[A-Za-z_]\w*/.test(stripped);
  if (!hasCStructure) {
    throw new AppError(
      'Input does not appear to contain a valid C or C++ function or code snippet.',
      400
    );
  }

  // Reject unbalanced delimiters or truncated expressions (e.g. `return a + ;` or `x = ;`)
  if (
    !checkBalancedDelimiters(stripped) ||
    /\breturn\s+[+\-*/%&|^<>!]+\s*;/.test(stripped) ||
    /(?:^|[^\s+\-])[ \t]+(?:[*/%&|^]|(?<![+\-])[+\-])\s*;/.test(stripped) ||
    /=\s*;/.test(stripped)
  ) {
    throw new AppError(
      'Invalid C/C++ syntax detected (unbalanced braces/parentheses or incomplete statement). Fix syntax errors before submitting.',
      400
    );
  }

  const detectedLanguage = detectCodeLanguage(normalizedCode);
  const languageNote =
    detectedLanguage === 'C++'
      ? 'C++ constructs detected. Active production model v1.2.0 was trained primarily on C functions; interpret probability scores as heuristic (C/C++ AST+CFG analysis is staged in experimental candidate v2.1.0-rc1).'
      : null;

  let projectId = null;
  if (rawProjectId !== undefined && rawProjectId !== null && rawProjectId !== '') {
    projectId = parsePositiveIntId(rawProjectId, 'project_id');
  }

  return {
    code: normalizedCode,
    projectId,
    detectedLanguage,
    languageNote,
  };
}
