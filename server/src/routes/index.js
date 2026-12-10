import { Router } from 'express';
import healthRoutes from './healthRoutes.js';
import projectRoutes from './projectRoutes.js';
import codeUploadRoutes from './codeUploadRoutes.js';
import analysisRoutes from './analysisRoutes.js';
import mlRoutes from './mlRoutes.js';
import copilotRoutes from './copilotRoutes.js';
import analyticsRoutes from './analyticsRoutes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/projects', projectRoutes);
router.use('/code-uploads', codeUploadRoutes);
router.use('/analysis-runs', analysisRoutes);
router.use('/ml', mlRoutes);
router.use('/copilot', copilotRoutes);
router.use('/analytics', analyticsRoutes);

export default router;
