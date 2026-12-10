import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  STORAGE_ROOT,
  TEMP_UPLOAD_DIR,
} from '../config/codeIntelligence.js';
import { AppError } from '../middleware/errorHandler.js';

export function isPathInsideRoot(targetPath, rootPath) {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(targetPath);
  return (
    resolvedTarget === resolvedRoot ||
    resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
  );
}

export async function ensureStorageDirectories() {
  await mkdir(STORAGE_ROOT, { recursive: true });
  await mkdir(TEMP_UPLOAD_DIR, { recursive: true });
}

export function resolveUploadDirectory(relativeDirectory) {
  if (!relativeDirectory || typeof relativeDirectory !== 'string') {
    throw new AppError('Invalid storage reference.', 500);
  }
  const resolved = path.resolve(STORAGE_ROOT, relativeDirectory);
  if (!isPathInsideRoot(resolved, STORAGE_ROOT) || resolved === STORAGE_ROOT) {
    throw new AppError('Resolved upload path escaped storage root.', 500);
  }
  return resolved;
}

export async function removePathSafely(targetPath, allowedRoot) {
  if (!targetPath || !allowedRoot) return;

  const resolvedTarget = path.resolve(targetPath);
  const resolvedRoot = path.resolve(allowedRoot);

  // Never allow deleting the root itself or anything outside allowedRoot
  if (
    resolvedTarget === resolvedRoot ||
    !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    console.warn('Blocked unsafe cleanup path outside dedicated root.');
    return;
  }

  try {
    await rm(resolvedTarget, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 60,
    });
  } catch (err) {
    console.warn(`Cleanup warning for storage entry: ${err.message}`);
  }
}

export async function cleanupProjectStorage(projectId) {
  const projectDir = path.join(STORAGE_ROOT, String(projectId));
  await removePathSafely(projectDir, STORAGE_ROOT);
}
