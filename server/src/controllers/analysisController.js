import { query } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import { startAnalysisForUpload } from '../services/analysisService.js';
import {
  parsePositiveIntId,
  validateFindingsQuery,
} from '../validators/codeIntelligenceValidator.js';

const RUN_COLUMNS = `
  ar.id,
  ar.project_id,
  ar.upload_id,
  ar.status,
  ar.scanner_name,
  ar.scanner_version,
  ar.error_message,
  ar.total_findings,
  ar.error_findings,
  ar.warning_findings,
  ar.info_findings,
  ar.started_at,
  ar.completed_at,
  ar.created_at,
  cu.original_filename AS upload_filename
`;

export async function triggerUploadAnalysis(req, res) {
  const uploadId = parsePositiveIntId(req.params.uploadId, 'upload ID');

  const uploadResult = await query(
    `
      SELECT id, project_id, storage_directory, upload_status
      FROM code_uploads
      WHERE id = $1
    `,
    [uploadId]
  );

  if (uploadResult.rowCount === 0) {
    throw new AppError('Code upload not found.', 404);
  }

  const uploadRecord = uploadResult.rows[0];
  if (uploadRecord.upload_status !== 'uploaded') {
    throw new AppError(
      'Cannot analyze an upload that did not complete extraction.',
      400
    );
  }

  const run = await startAnalysisForUpload(uploadRecord);

  res.status(202).json({
    status: 'ok',
    message: 'Static code analysis started.',
    data: run,
  });
}

export async function getAnalysisRunById(req, res) {
  const runId = parsePositiveIntId(req.params.runId, 'analysis run ID');

  const result = await query(
    `
      SELECT ${RUN_COLUMNS}
      FROM analysis_runs ar
      JOIN code_uploads cu ON cu.id = ar.upload_id
      WHERE ar.id = $1
    `,
    [runId]
  );

  if (result.rowCount === 0) {
    throw new AppError('Analysis run not found.', 404);
  }

  res.status(200).json({
    status: 'ok',
    data: result.rows[0],
  });
}

export async function getAnalysisRunFindings(req, res) {
  const runId = parsePositiveIntId(req.params.runId, 'analysis run ID');

  const runCheck = await query(
    'SELECT id, status FROM analysis_runs WHERE id = $1',
    [runId]
  );
  if (runCheck.rowCount === 0) {
    throw new AppError('Analysis run not found.', 404);
  }

  const { severity, search, sortSql, sortOrder } = validateFindingsQuery(
    req.query
  );

  const conditions = ['analysis_run_id = $1'];
  const params = [runId];

  if (severity) {
    params.push(severity);
    conditions.push(`severity = $${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`);
    conditions.push(
      `(file_path ILIKE $${params.length} OR message ILIKE $${params.length} OR rule_id ILIKE $${params.length} OR title ILIKE $${params.length})`
    );
  }

  const result = await query(
    `
      SELECT
        id,
        analysis_run_id,
        rule_id,
        title,
        message,
        severity,
        original_severity,
        file_path,
        start_line,
        end_line,
        code_snippet,
        category,
        cwe,
        owasp,
        created_at
      FROM analysis_findings
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${sortSql} ${sortOrder}, file_path ASC, start_line ASC, id ASC
    `,
    params
  );

  res.status(200).json({
    status: 'ok',
    count: result.rowCount,
    data: result.rows,
  });
}

export async function listProjectAnalysisRuns(req, res) {
  const projectId = parsePositiveIntId(req.params.id, 'project ID');

  const projectCheck = await query('SELECT id FROM projects WHERE id = $1', [
    projectId,
  ]);
  if (projectCheck.rowCount === 0) {
    throw new AppError('Project not found.', 404);
  }

  const result = await query(
    `
      SELECT ${RUN_COLUMNS}
      FROM analysis_runs ar
      JOIN code_uploads cu ON cu.id = ar.upload_id
      WHERE ar.project_id = $1
      ORDER BY ar.created_at DESC, ar.id DESC
    `,
    [projectId]
  );

  res.status(200).json({
    status: 'ok',
    count: result.rowCount,
    data: result.rows,
  });
}
