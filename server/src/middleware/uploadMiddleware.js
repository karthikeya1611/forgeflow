import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  TEMP_UPLOAD_DIR,
  UPLOAD_LIMITS,
} from '../config/codeIntelligence.js';
import { AppError } from '../middleware/errorHandler.js';
import { removePathSafely } from '../services/storageService.js';

fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination(req, file, cb) {
    fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });
    cb(null, TEMP_UPLOAD_DIR);
  },
  filename(req, file, cb) {
    cb(null, `${crypto.randomUUID()}.zip`);
  },
});

const ALLOWED_ZIP_MIMETYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
  'multipart/x-zip',
  'application/octet-stream',
]);

function zipFileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext !== '.zip') {
    cb(new AppError('Only .zip archive files are supported.', 400));
    return;
  }

  if (file.mimetype && !ALLOWED_ZIP_MIMETYPES.has(file.mimetype.toLowerCase())) {
    cb(new AppError('Invalid MIME type. Expected a ZIP archive.', 400));
    return;
  }

  cb(null, true);
}

const upload = multer({
  storage,
  limits: {
    fileSize: UPLOAD_LIMITS.maxArchiveBytes,
    files: 1,
  },
  fileFilter: zipFileFilter,
});

export function uploadCodeZipMiddleware(req, res, next) {
  const singleUpload = upload.single('archive');

  singleUpload(req, res, async (err) => {
    if (!err) {
      next();
      return;
    }

    if (req.file?.path) {
      await removePathSafely(req.file.path, TEMP_UPLOAD_DIR);
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        next(
          new AppError(
            'Archive exceeds maximum allowed size of 25 MB.',
            413
          )
        );
        return;
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
        next(
          new AppError(
            'Upload exactly one ZIP file using the "archive" field.',
            400
          )
        );
        return;
      }
      next(new AppError(`Upload failed: ${err.message}`, 400));
      return;
    }

    next(err);
  });
}
