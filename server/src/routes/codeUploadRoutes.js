import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getCodeUploadById } from '../controllers/codeUploadController.js';
import { triggerUploadAnalysis } from '../controllers/analysisController.js';

const router = Router();

router.get('/:uploadId', asyncHandler(getCodeUploadById));
router.post('/:uploadId/analyze', asyncHandler(triggerUploadAnalysis));

export default router;
