import pool, { query } from '../db/pool.js';
import { resolveUploadDirectory } from './storageService.js';
import { runSemgrepScan } from './semgrepService.js';

async function executeAnalysisRun(runId, extractDir) {
  try {
    await query(
      `
        UPDATE analysis_runs
        SET status = 'running', started_at = NOW()
        WHERE id = $1
      `,
      [runId]
    );

    const scanResult = await runSemgrepScan(extractDir);
    const findings = scanResult.findings;

    let errorFindings = 0;
    let warningFindings = 0;
    let infoFindings = 0;

    for (const f of findings) {
      if (f.severity === 'ERROR') errorFindings += 1;
      else if (f.severity === 'WARNING') warningFindings += 1;
      else infoFindings += 1;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      for (const f of findings) {
        await client.query(
          `
            INSERT INTO analysis_findings (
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
              owasp
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb)
          `,
          [
            runId,
            f.rule_id,
            f.title,
            f.message,
            f.severity,
            f.original_severity,
            f.file_path,
            f.start_line,
            f.end_line,
            f.code_snippet,
            f.category,
            JSON.stringify(f.cwe),
            JSON.stringify(f.owasp),
          ]
        );
      }

      await client.query(
        `
          UPDATE analysis_runs
          SET
            status = 'completed',
            scanner_name = $2,
            scanner_version = $3,
            total_findings = $4,
            error_findings = $5,
            warning_findings = $6,
            info_findings = $7,
            error_message = NULL,
            completed_at = NOW()
          WHERE id = $1
        `,
        [
          runId,
          scanResult.scannerName,
          scanResult.scannerVersion,
          findings.length,
          errorFindings,
          warningFindings,
          infoFindings,
        ]
      );

      await client.query('COMMIT');
    } catch (dbErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw dbErr;
    } finally {
      client.release();
    }
  } catch (err) {
    const safeError = String(
      err?.message || 'Static analysis execution failed.'
    ).slice(0, 1000);

    await query(
      `
        UPDATE analysis_runs
        SET
          status = 'failed',
          error_message = $2,
          completed_at = NOW()
        WHERE id = $1
      `,
      [runId, safeError]
    ).catch((updateErr) => {
      console.error('Failed to persist failed analysis state:', updateErr.message);
    });
  }
}

export async function startAnalysisForUpload(uploadRecord) {
  const extractDir = resolveUploadDirectory(uploadRecord.storage_directory);

  const insertResult = await query(
    `
      INSERT INTO analysis_runs (
        project_id,
        upload_id,
        status,
        scanner_name
      )
      VALUES ($1, $2, 'pending', 'Semgrep Community Edition')
      RETURNING
        id,
        project_id,
        upload_id,
        status,
        scanner_name,
        scanner_version,
        error_message,
        total_findings,
        error_findings,
        warning_findings,
        info_findings,
        started_at,
        completed_at,
        created_at
    `,
    [uploadRecord.project_id, uploadRecord.id]
  );

  const run = insertResult.rows[0];

  // Execute asynchronously so POST /analyze returns 202 Accepted immediately
  setImmediate(() => {
    executeAnalysisRun(run.id, extractDir);
  });

  return run;
}
