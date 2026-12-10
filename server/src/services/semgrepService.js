import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { SEMGREP_CONFIG } from '../config/codeIntelligence.js';
import { isPathInsideRoot } from './storageService.js';

function isExecutableFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function findExecutableInPath(candidates) {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);

  for (const dir of dirs) {
    for (const candidate of candidates) {
      const fullPath = path.join(dir, candidate);
      if (isExecutableFile(fullPath)) {
        return fullPath;
      }
    }
  }
  return null;
}

function runCommand(command, args, { cwd, timeoutMs, maxOutputBytes }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        SEMGREP_SEND_METRICS: 'off',
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    let totalBytes = 0;
    let timedOut = false;
    let outputExceeded = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    const trackBytes = (chunk, target) => {
      totalBytes += chunk.length;
      if (totalBytes > maxOutputBytes) {
        outputExceeded = true;
        child.kill();
        return;
      }
      target.push(chunk);
    };

    child.stdout.on('data', (chunk) => trackBytes(chunk, stdoutChunks));
    child.stderr.on('data', (chunk) => trackBytes(chunk, stderrChunks));

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error('Semgrep scan timed out before completion.'));
        return;
      }
      if (outputExceeded) {
        reject(
          new Error('Semgrep output exceeded maximum allowed buffer size.')
        );
        return;
      }
      resolve({
        exitCode: code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
}

export async function resolveSemgrepCommand() {
  const configuredBin =
    process.env.SEMGREP_BIN || SEMGREP_CONFIG.executableOverride;
  if (configuredBin) {
    const overridePath = path.resolve(configuredBin.trim());
    if (isExecutableFile(overridePath)) {
      return { command: overridePath, baseArgs: [] };
    }
    return null;
  }

  const candidates =
    process.platform === 'win32'
      ? ['semgrep.exe', 'semgrep.cmd', 'semgrep']
      : ['semgrep'];

  const directBinary = findExecutableInPath(candidates);
  if (directBinary) {
    return { command: directBinary, baseArgs: [] };
  }

  // Fallback check: python -m semgrep
  const pythonCandidates =
    process.platform === 'win32'
      ? ['python.exe', 'python3.exe']
      : ['python3', 'python'];
  const pythonBin = findExecutableInPath(pythonCandidates);
  if (pythonBin) {
    try {
      const check = await runCommand(pythonBin, ['-m', 'semgrep', '--version'], {
        cwd: process.cwd(),
        timeoutMs: 10000,
        maxOutputBytes: 64 * 1024,
      });
      if (check.exitCode === 0) {
        return { command: pythonBin, baseArgs: ['-m', 'semgrep'] };
      }
    } catch {
      // semgrep module not available in Python
    }
  }

  return null;
}

export async function getSemgrepVersion(resolvedCmd, cwd) {
  const result = await runCommand(
    resolvedCmd.command,
    [...resolvedCmd.baseArgs, '--version'],
    {
      cwd,
      timeoutMs: 15000,
      maxOutputBytes: 64 * 1024,
    }
  );
  if (result.exitCode !== 0) {
    return null;
  }
  const versionLine = result.stdout.trim().split(/\r?\n/)[0] || '';
  return versionLine.slice(0, 60) || null;
}

function sanitizeText(text, extractDir) {
  if (!text) return '';
  const escapedDir = extractDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(text)
    .replace(new RegExp(escapedDir, 'gi'), '.')
    .replace(/[A-Za-z]:\\[^\s'"]+/g, (match) => path.basename(match));
}

function normalizeSeverity(rawSeverity) {
  const upper = String(rawSeverity || '').trim().toUpperCase();
  if (upper === 'ERROR' || upper === 'CRITICAL' || upper === 'HIGH') {
    return 'ERROR';
  }
  if (upper === 'WARNING' || upper === 'MEDIUM') {
    return 'WARNING';
  }
  return 'INFO';
}

function formatRuleTitle(checkId) {
  if (!checkId) return 'Security Finding';
  const tail = String(checkId).split('.').pop() || checkId;
  return tail
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .slice(0, 255);
}

function toStringArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  return [String(value).trim()].filter(Boolean);
}

function normalizeRelativeFilePath(rawPath, extractDir) {
  const resolved = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(extractDir, rawPath);

  if (isPathInsideRoot(resolved, extractDir)) {
    return path.relative(extractDir, resolved).replace(/\\/g, '/');
  }
  return String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

async function readSnippetFromDisk(extractDir, relativeFilePath, startLine, endLine) {
  const resolved = path.resolve(extractDir, relativeFilePath);
  if (!isPathInsideRoot(resolved, extractDir)) {
    return '';
  }

  try {
    const content = await readFile(resolved, 'utf8');
    const lines = content.split(/\r?\n/);
    const from = Math.max(1, startLine - 2);
    const to = Math.min(lines.length, Math.max(startLine, endLine) + 2);
    const snippetLines = [];
    for (let lineNo = from; lineNo <= to; lineNo += 1) {
      snippetLines.push(`${lineNo} | ${lines[lineNo - 1] ?? ''}`);
    }
    return snippetLines.join('\n').slice(0, 1500);
  } catch {
    return '';
  }
}

export async function runSemgrepScan(extractDir) {
  const resolvedCmd = await resolveSemgrepCommand();
  if (!resolvedCmd) {
    throw new Error(
      'Semgrep Community Edition CLI is not installed or not available on PATH. Install Semgrep (for example via WSL2/Linux or set SEMGREP_BIN in server/.env) to execute scans.'
    );
  }

  const scanArgs = [
    ...resolvedCmd.baseArgs,
    'scan',
    '--config',
    SEMGREP_CONFIG.ruleset,
    '--json',
    '--metrics=off',
    '--no-git-ignore',
    '.',
  ];

  const execResult = await runCommand(resolvedCmd.command, scanArgs, {
    cwd: extractDir,
    timeoutMs: SEMGREP_CONFIG.timeoutMs,
    maxOutputBytes: SEMGREP_CONFIG.maxOutputBytes,
  });

  let parsed = null;
  if (execResult.stdout && execResult.stdout.trim()) {
    try {
      parsed = JSON.parse(execResult.stdout);
    } catch {
      parsed = null;
    }
  }

  if (!parsed || !Array.isArray(parsed.results)) {
    const reason = sanitizeText(
      execResult.stderr || 'Semgrep returned invalid or empty JSON output.',
      extractDir
    ).trim();
    throw new Error(reason || 'Semgrep scan failed to produce valid JSON.');
  }

  const version =
    typeof parsed.version === 'string' && parsed.version.trim()
      ? parsed.version.trim().slice(0, 60)
      : null;

  // Semgrep exit codes >= 2 indicate CLI execution failure when no valid results are produced
  if (
    typeof execResult.exitCode === 'number' &&
    execResult.exitCode >= 2 &&
    parsed.results.length === 0
  ) {
    const errorDetail =
      parsed.errors?.[0]?.message ||
      sanitizeText(execResult.stderr, extractDir) ||
      `Semgrep exited with status code ${execResult.exitCode}.`;
    throw new Error(errorDetail);
  }

  const findings = [];
  for (const item of parsed.results) {
    const ruleId = String(item.check_id || 'semgrep-rule').slice(0, 255);
    const rawSeverity = item.extra?.severity || 'INFO';
    const severity = normalizeSeverity(rawSeverity);
    const relativePath = normalizeRelativeFilePath(item.path || '', extractDir);
    const startLine = Math.max(1, Number(item.start?.line) || 1);
    const endLine = Math.max(startLine, Number(item.end?.line) || startLine);

    let snippet = await readSnippetFromDisk(
      extractDir,
      relativePath,
      startLine,
      endLine
    );
    if (
      !snippet &&
      typeof item.extra?.lines === 'string' &&
      item.extra.lines !== 'requires login'
    ) {
      snippet = item.extra.lines.slice(0, 1500);
    }

    const metadata = item.extra?.metadata || {};

    findings.push({
      rule_id: ruleId,
      title: formatRuleTitle(ruleId),
      message: sanitizeText(
        item.extra?.message || 'Potential issue detected by Semgrep.',
        extractDir
      ),
      severity,
      original_severity: String(rawSeverity).slice(0, 40),
      file_path: relativePath,
      start_line: startLine,
      end_line: endLine,
      code_snippet: snippet,
      category: metadata.category ? String(metadata.category).slice(0, 120) : null,
      cwe: toStringArray(metadata.cwe),
      owasp: toStringArray(metadata.owasp),
    });
  }

  return {
    scannerName: 'Semgrep Community Edition',
    scannerVersion: version,
    findings,
  };
}
