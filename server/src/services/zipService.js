import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdir, open, stat } from 'node:fs/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import {
  ALLOWED_EXTENSIONS,
  IGNORED_DIRECTORIES,
  STORAGE_ROOT,
  TEMP_UPLOAD_DIR,
  UPLOAD_LIMITS,
} from '../config/codeIntelligence.js';
import { AppError } from '../middleware/errorHandler.js';
import { buildFileInventory } from './inventoryService.js';
import {
  ensureStorageDirectories,
  isPathInsideRoot,
  removePathSafely,
} from './storageService.js';

const ZIP_SIGNATURES = [
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), // Local file header
  Buffer.from([0x50, 0x4b, 0x05, 0x06]), // Empty archive EOCD
  Buffer.from([0x50, 0x4b, 0x07, 0x08]), // Spanned archive signature
];

async function verifyZipSignature(filePath) {
  const fileStat = await stat(filePath);
  if (fileStat.size === 0) {
    throw new AppError('Uploaded ZIP file is empty.', 400);
  }
  if (fileStat.size > UPLOAD_LIMITS.maxArchiveBytes) {
    throw new AppError(
      'Archive exceeds maximum allowed size of 25 MB.',
      413
    );
  }

  const handle = await open(filePath, 'r');
  try {
    const header = Buffer.alloc(4);
    const { bytesRead } = await handle.read(header, 0, 4, 0);
    if (bytesRead < 4) {
      throw new AppError('Invalid or corrupted ZIP archive.', 400);
    }
    const matchesZip = ZIP_SIGNATURES.some((sig) => header.equals(sig));
    if (!matchesZip) {
      throw new AppError(
        'File signature does not match a valid ZIP archive.',
        400
      );
    }
  } finally {
    await handle.close();
  }
}

function validateArchiveEntryPath(rawName, extractDir) {
  if (!rawName || typeof rawName !== 'string') {
    throw new AppError('Archive contains an invalid entry path.', 400);
  }

  if (rawName.includes('\0')) {
    throw new AppError('Archive contains an unsafe NUL-byte path.', 400);
  }

  const normalizedSlashes = rawName.replace(/\\/g, '/');

  // Reject absolute paths (POSIX leading slash or Windows drive letter / UNC)
  if (
    normalizedSlashes.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalizedSlashes)
  ) {
    throw new AppError(
      'Archive contains an unsafe absolute file path.',
      400
    );
  }

  const rawSegments = normalizedSlashes.split('/').filter((s) => s.length > 0);
  for (const seg of rawSegments) {
    if (seg === '..' || seg === '.') {
      throw new AppError(
        'Archive contains an unsafe directory traversal path.',
        400
      );
    }
  }

  const relativePath = rawSegments.join('/');
  const resolvedPath = path.resolve(extractDir, relativePath);

  if (!isPathInsideRoot(resolvedPath, extractDir) || resolvedPath === extractDir) {
    throw new AppError(
      'Archive path validation failed (directory traversal blocked).',
      400
    );
  }

  return {
    relativePath,
    segments: rawSegments,
    resolvedPath,
  };
}

function isSymlinkEntry(entry) {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function isEncryptedEntry(entry) {
  return (entry.generalPurposeBitFlag & 0x1) !== 0;
}

function shouldIgnoreSegments(segments) {
  return segments.some((seg) => IGNORED_DIRECTORIES.has(seg));
}

function streamEntryToFile(zipfile, entry, destPath, currentTotalBytes) {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, readStream) => {
      if (err) {
        reject(new AppError('Failed to read archive entry stream.', 400));
        return;
      }

      const writeStream = fs.createWriteStream(destPath, { flags: 'wx' });
      let entryBytes = 0;
      let settled = false;

      const fail = (error) => {
        if (settled) return;
        settled = true;
        readStream.destroy();
        writeStream.destroy();
        reject(error);
      };

      readStream.on('data', (chunk) => {
        entryBytes += chunk.length;

        if (entryBytes > UPLOAD_LIMITS.maxSingleFileBytes) {
          fail(
            new AppError(
              'Archive entry exceeds maximum individual file limit of 5 MB.',
              400
            )
          );
          return;
        }

        if (
          currentTotalBytes + entryBytes >
          UPLOAD_LIMITS.maxTotalExtractedBytes
        ) {
          fail(
            new AppError(
              'Extracted archive exceeds maximum total limit of 150 MB.',
              400
            )
          );
        }
      });

      readStream.on('error', () => {
        fail(new AppError('Corrupted ZIP entry encountered.', 400));
      });

      writeStream.on('error', () => {
        fail(new AppError('Failed while writing extracted source file.', 500));
      });

      writeStream.on('finish', () => {
        if (settled) return;
        settled = true;
        resolve(entryBytes);
      });

      readStream.pipe(writeStream);
    });
  });
}

function openZip(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(
      filePath,
      { lazyEntries: true, autoClose: true, validateEntrySizes: true },
      (err, zipfile) => {
        if (err) {
          reject(new AppError('Invalid or corrupted ZIP archive.', 400));
          return;
        }
        resolve(zipfile);
      }
    );
  });
}

function closeZipSafely(zipfile) {
  if (!zipfile || !zipfile.isOpen) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = setTimeout(finish, 500);
    zipfile.once('close', () => {
      clearTimeout(timer);
      finish();
    });
    try {
      zipfile.close();
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
}

export async function extractProjectZip({ projectId, tempZipPath }) {
  await ensureStorageDirectories();

  const uploadUid = crypto.randomUUID();
  const relativeStorageDir = path.join(String(projectId), uploadUid);
  const extractDir = path.resolve(STORAGE_ROOT, relativeStorageDir);
  let zipfile = null;

  try {
    await verifyZipSignature(tempZipPath);
    await mkdir(extractDir, { recursive: true });

    zipfile = await openZip(tempZipPath);

    const extractedFiles = [];
    let entryCount = 0;
    let totalArchiveFiles = 0;
    let totalExtractedBytes = 0;

    await new Promise((resolve, reject) => {
      let aborted = false;

      const abortWith = (error) => {
        if (aborted) return;
        aborted = true;
        reject(error);
      };

      zipfile.on('error', (err) => {
        abortWith(
          new AppError(
            err?.message?.includes('encrypted')
              ? 'Encrypted ZIP archives are not supported.'
              : 'Unable to parse ZIP archive.',
            400
          )
        );
      });

      zipfile.on('end', () => {
        if (!aborted) resolve();
      });

      zipfile.on('entry', async (entry) => {
        if (aborted) return;

        try {
          entryCount += 1;
          if (entryCount > UPLOAD_LIMITS.maxArchiveEntries) {
            abortWith(
              new AppError(
                `Archive exceeds maximum limit of ${UPLOAD_LIMITS.maxArchiveEntries} entries.`,
                400
              )
            );
            return;
          }

          if (isEncryptedEntry(entry)) {
            abortWith(
              new AppError('Encrypted ZIP archives are not supported.', 400)
            );
            return;
          }

          if (isSymlinkEntry(entry)) {
            abortWith(
              new AppError(
                'Archive contains a symbolic link, which is rejected for security.',
                400
              )
            );
            return;
          }

          // Directory entries end with "/"
          if (/\/$/.test(entry.fileName)) {
            // Still validate directory path for traversal/absolute segments
            if (entry.fileName !== '/') {
              validateArchiveEntryPath(
                entry.fileName.replace(/\/+$/, ''),
                extractDir
              );
            } else {
              abortWith(
                new AppError('Archive contains an unsafe root path.', 400)
              );
              return;
            }
            zipfile.readEntry();
            return;
          }

          const { relativePath, segments, resolvedPath } =
            validateArchiveEntryPath(entry.fileName, extractDir);

          if (shouldIgnoreSegments(segments)) {
            zipfile.readEntry();
            return;
          }

          totalArchiveFiles += 1;

          const ext = path.extname(relativePath).toLowerCase();
          if (!ALLOWED_EXTENSIONS.has(ext)) {
            zipfile.readEntry();
            return;
          }

          if (entry.uncompressedSize > UPLOAD_LIMITS.maxSingleFileBytes) {
            abortWith(
              new AppError(
                'Archive entry exceeds maximum individual file limit of 5 MB.',
                400
              )
            );
            return;
          }

          if (
            totalExtractedBytes + entry.uncompressedSize >
            UPLOAD_LIMITS.maxTotalExtractedBytes
          ) {
            abortWith(
              new AppError(
                'Extracted archive exceeds maximum total limit of 150 MB.',
                400
              )
            );
            return;
          }

          await mkdir(path.dirname(resolvedPath), { recursive: true });
          const bytesWritten = await streamEntryToFile(
            zipfile,
            entry,
            resolvedPath,
            totalExtractedBytes
          );

          totalExtractedBytes += bytesWritten;
          extractedFiles.push({
            relativePath,
            size: bytesWritten,
          });

          zipfile.readEntry();
        } catch (err) {
          abortWith(err);
        }
      });

      zipfile.readEntry();
    });

    if (entryCount === 0) {
      throw new AppError('Uploaded ZIP archive is empty.', 400);
    }

    if (extractedFiles.length === 0) {
      throw new AppError(
        'No supported source or configuration files were found in the uploaded ZIP archive.',
        400
      );
    }

    const inventory = buildFileInventory(extractedFiles, totalArchiveFiles);

    return {
      uploadUid,
      relativeStorageDir,
      inventory,
    };
  } catch (err) {
    await closeZipSafely(zipfile);
    await removePathSafely(extractDir, STORAGE_ROOT);
    throw err;
  } finally {
    await closeZipSafely(zipfile);
    await removePathSafely(tempZipPath, TEMP_UPLOAD_DIR);
  }
}
