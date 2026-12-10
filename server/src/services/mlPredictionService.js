import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REPO_ROOT = path.resolve(__dirname, '../../..');
const ML_ROOT = path.join(REPO_ROOT, 'ml');
const PREDICT_SCRIPT_PATH = path.join(ML_ROOT, 'src', 'predict.py');
const MODEL_ARTIFACT_PATH = path.join(
  ML_ROOT,
  'artifacts',
  'code_risk_pipeline.joblib'
);
const MODEL_METADATA_PATH = path.join(
  ML_ROOT,
  'artifacts',
  'model_metadata.json'
);

const ML_TIMEOUT_MS = 30000;
const ML_MAX_OUTPUT_BYTES = 1024 * 1024;

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveMlPythonExecutable() {
  if (env.mlPythonBin) {
    const candidate = path.isAbsolute(env.mlPythonBin)
      ? env.mlPythonBin
      : path.resolve(REPO_ROOT, env.mlPythonBin);
    if (isFile(candidate)) {
      return candidate;
    }
    return null;
  }

  const defaultCandidate =
    process.platform === 'win32'
      ? path.join(ML_ROOT, '.venv', 'Scripts', 'python.exe')
      : path.join(ML_ROOT, '.venv', 'bin', 'python');

  return isFile(defaultCandidate) ? defaultCandidate : null;
}

export async function getMlHealthStatus() {
  const pythonBin = resolveMlPythonExecutable();
  const scriptExists = isFile(PREDICT_SCRIPT_PATH);
  const artifactExists = isFile(MODEL_ARTIFACT_PATH);
  const metadataExists = isFile(MODEL_METADATA_PATH);

  let modelVersion = null;
  if (metadataExists) {
    try {
      const metadata = JSON.parse(await readFile(MODEL_METADATA_PATH, 'utf8'));
      modelVersion = metadata?.model_version || null;
    } catch {
      modelVersion = null;
    }
  }

  const available = Boolean(pythonBin && scriptExists && artifactExists);

  return {
    available,
    pythonConfigured: Boolean(pythonBin),
    artifactReady: artifactExists,
    supportedLanguage: 'C',
    modelVersion,
  };
}

export async function getMlModelInfo() {
  if (!isFile(MODEL_METADATA_PATH)) {
    throw new AppError(
      'Trained ML model metadata is not available yet. Run the ML training & evaluation pipeline first.',
      503
    );
  }

  const metadata = JSON.parse(await readFile(MODEL_METADATA_PATH, 'utf8'));

  return {
    model_name: metadata.model_name,
    model_version: metadata.model_version,
    dataset_name: metadata.dataset_name,
    dataset_id: metadata.dataset_id,
    supported_language: metadata.supported_language,
    training_sample_count: metadata.splits?.train_samples ?? null,
    validation_sample_count: metadata.splits?.validation_samples ?? null,
    test_sample_count: metadata.splits?.test_samples ?? null,
    positive_class: metadata.positive_class ?? { id: 1, label: 'Insecure' },
    final_test_metrics: metadata.test_metrics ?? null,
    validation_metrics: metadata.validation_metrics?.logistic_regression ?? null,
    trained_at: metadata.trained_at ?? null,
  };
}

export function runMlPrediction(code) {
  const pythonBin = resolveMlPythonExecutable();
  if (!pythonBin) {
    throw new AppError(
      'Python virtual environment for ML predictions is not configured or missing.',
      503
    );
  }

  if (!isFile(PREDICT_SCRIPT_PATH) || !isFile(MODEL_ARTIFACT_PATH)) {
    throw new AppError(
      'Trained ML model artifact is missing. Train and evaluate the model in ml/ first.',
      503
    );
  }

  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [PREDICT_SCRIPT_PATH], {
      cwd: ML_ROOT,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    let totalBytes = 0;
    let settled = false;

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    const timer = setTimeout(() => {
      child.kill();
      finishError(new AppError('ML prediction timed out.', 504));
    }, ML_TIMEOUT_MS);

    const track = (chunk, target) => {
      totalBytes += chunk.length;
      if (totalBytes > ML_MAX_OUTPUT_BYTES) {
        child.kill();
        finishError(
          new AppError('ML prediction output exceeded buffer limit.', 502)
        );
        return;
      }
      target.push(chunk);
    };

    child.stdout.on('data', (chunk) => track(chunk, stdoutChunks));
    child.stderr.on('data', (chunk) => track(chunk, stderrChunks));

    child.on('error', () => {
      finishError(new AppError('Failed to launch ML prediction runtime.', 502));
    });

    child.on('close', (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();

      if (exitCode !== 0) {
        reject(
          new AppError(
            stderr || 'ML prediction process exited with an error.',
            502
          )
        );
        return;
      }

      try {
        const parsed = JSON.parse(stdout);
        if (
          typeof parsed?.prediction !== 'string' ||
          (parsed.predicted_class !== 0 && parsed.predicted_class !== 1) ||
          typeof parsed.secure_probability !== 'number' ||
          typeof parsed.insecure_probability !== 'number'
        ) {
          reject(new AppError('ML prediction returned malformed output.', 502));
          return;
        }
        resolve(parsed);
      } catch {
        reject(
          new AppError('ML prediction did not return valid JSON output.', 502)
        );
      }
    });

    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code }));
  });
}
