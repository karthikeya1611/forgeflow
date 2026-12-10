import crypto from 'node:crypto';
import { query } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  getMlHealthStatus,
  getMlModelInfo,
  runMlPrediction,
} from '../services/mlPredictionService.js';
import { parsePositiveIntId } from '../validators/codeIntelligenceValidator.js';
import { validateMlPredictPayload } from '../validators/mlValidator.js';

const PREDICTION_COLUMNS = `
  id,
  project_id,
  code_hash,
  predicted_label,
  predicted_class,
  secure_probability,
  insecure_probability,
  model_version,
  created_at
`;

export async function getMlHealth(req, res) {
  const health = await getMlHealthStatus();

  res.status(200).json({
    status: 'ok',
    service: 'ForgeFlow ML Risk Prediction',
    ...health,
  });
}

export async function getModelInfo(req, res) {
  const info = await getMlModelInfo();

  res.status(200).json({
    status: 'ok',
    data: info,
  });
}

export async function predictCodeRisk(req, res) {
  const { code, projectId, detectedLanguage, languageNote } =
    validateMlPredictPayload(req.body);

  if (projectId !== null) {
    const projRes = await query('SELECT id FROM projects WHERE id = $1', [
      projectId,
    ]);
    if (projRes.rowCount === 0) {
      throw new AppError('Project not found.', 404);
    }
  }

  const predictionResult = await runMlPrediction(code);
  const codeHash = crypto.createHash('sha256').update(code, 'utf8').digest('hex');

  const insertRes = await query(
    `
      INSERT INTO ml_predictions (
        project_id,
        code_hash,
        predicted_label,
        predicted_class,
        secure_probability,
        insecure_probability,
        model_version
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING ${PREDICTION_COLUMNS}
    `,
    [
      projectId,
      codeHash,
      predictionResult.prediction,
      predictionResult.predicted_class,
      predictionResult.secure_probability,
      predictionResult.insecure_probability,
      String(predictionResult.model_version || '1.0.0').slice(0, 40),
    ]
  );

  const saved = insertRes.rows[0];

  res.status(200).json({
    status: 'ok',
    data: {
      ...saved,
      prediction: predictionResult.prediction,
      detected_language: detectedLanguage,
      language_note: languageNote,
    },
  });
}

export async function listProjectMlPredictions(req, res) {
  const projectId = parsePositiveIntId(req.params.id, 'project ID');

  const projRes = await query('SELECT id FROM projects WHERE id = $1', [
    projectId,
  ]);
  if (projRes.rowCount === 0) {
    throw new AppError('Project not found.', 404);
  }

  const result = await query(
    `
      SELECT ${PREDICTION_COLUMNS}
      FROM ml_predictions
      WHERE project_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 25
    `,
    [projectId]
  );

  res.status(200).json({
    status: 'ok',
    count: result.rowCount,
    data: result.rows,
  });
}
