import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  getAnalysisRunById,
  getAnalysisRunFindings,
} from '../controllers/analysisController.js';

const router = Router();

router.get('/:runId', asyncHandler(getAnalysisRunById));
router.get('/:runId/findings', asyncHandler(getAnalysisRunFindings));

export default router;
