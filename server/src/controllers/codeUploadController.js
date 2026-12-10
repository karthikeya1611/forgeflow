import { query } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  STORAGE_ROOT,
  TEMP_UPLOAD_DIR,
} from '../config/codeIntelligence.js';
import {
  removePathSafely,
  resolveUploadDirectory,
} from '../services/storageService.js';
import { extractProjectZip } from '../services/zipService.js';
import { parsePositiveIntId } from '../validators/codeIntelligenceValidator.js';

const UPLOAD_PUBLIC_COLUMNS = `
  id,
  project_id,
  upload_uid,
  original_filename,
  total_files,
  supported_files,
  total_size,
  detected_languages,
  upload_status,
  created_at
`;

async function ensureProjectExists(projectId) {
  const result = await query('SELECT id FROM projects WHERE id = $1', [
    projectId,
  ]);
  if (result.rowCount === 0) {
    throw new AppError('Project not found.', 404);
  }
}

export async function uploadProjectCodebase(req, res) {
  const tempZipPath = req.file?.path;

  try {
    const projectId = parsePositiveIntId(req.params.id, 'project ID');

    if (!req.file) {
      throw new AppError(
        'A ZIP archive file is required (field name: "archive").',
        400
      );
    }

    await ensureProjectExists(projectId);

    const extraction = await extractProjectZip({
      projectId,
      tempZipPath,
    });

    try {
      const result = await query(
        `
          INSERT INTO code_uploads (
            project_id,
            upload_uid,
            original_filename,
            storage_directory,
            total_files,
            supported_files,
            total_size,
            detected_languages,
            upload_status
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'uploaded')
          RETURNING ${UPLOAD_PUBLIC_COLUMNS}
        `,
        [
          projectId,
          extraction.uploadUid,
          String(req.file.originalname || 'codebase.zip').slice(0, 255),
          extraction.relativeStorageDir,
          extraction.inventory.totalFiles,
          extraction.inventory.supportedFiles,
          extraction.inventory.totalSize,
          JSON.stringify(extraction.inventory),
        ]
      );

      res.status(201).json({
        status: 'ok',
        message: 'Codebase uploaded and extracted successfully.',
        data: result.rows[0],
      });
    } catch (err) {
      // Roll back extracted disk folder if DB persistence fails
      try {
        const dirToClean = resolveUploadDirectory(
          extraction.relativeStorageDir
        );
        await removePathSafely(dirToClean, STORAGE_ROOT);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  } catch (err) {
    if (tempZipPath) {
      await removePathSafely(tempZipPath, TEMP_UPLOAD_DIR);
    }
    throw err;
  }
}

export async function listProjectUploads(req, res) {
  const projectId = parsePositiveIntId(req.params.id, 'project ID');
  await ensureProjectExists(projectId);

  const result = await query(
    `
      SELECT ${UPLOAD_PUBLIC_COLUMNS}
      FROM code_uploads
      WHERE project_id = $1
      ORDER BY created_at DESC, id DESC
    `,
    [projectId]
  );

  res.status(200).json({
    status: 'ok',
    count: result.rowCount,
    data: result.rows,
  });
}

export async function getCodeUploadById(req, res) {
  const uploadId = parsePositiveIntId(req.params.uploadId, 'upload ID');

  const result = await query(
    `SELECT ${UPLOAD_PUBLIC_COLUMNS} FROM code_uploads WHERE id = $1`,
    [uploadId]
  );

  if (result.rowCount === 0) {
    throw new AppError('Code upload not found.', 404);
  }

  res.status(200).json({
    status: 'ok',
    data: result.rows[0],
  });
}
