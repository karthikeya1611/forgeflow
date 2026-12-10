import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  getMlHealth,
  getModelInfo,
  predictCodeRisk,
} from '../controllers/mlController.js';

const router = Router();

router.get('/health', asyncHandler(getMlHealth));
router.get('/model-info', asyncHandler(getModelInfo));
router.post('/predict', asyncHandler(predictCodeRisk));

export default router;
