import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { uploadCodeZipMiddleware } from '../middleware/uploadMiddleware.js';
import { parsePositiveIntId } from '../validators/codeIntelligenceValidator.js';
import {
  createProject,
  deleteProject,
  getProjectById,
  listProjects,
  updateProject,
} from '../controllers/projectController.js';
import {
  listProjectUploads,
  uploadProjectCodebase,
} from '../controllers/codeUploadController.js';
import { listProjectAnalysisRuns } from '../controllers/analysisController.js';
import { listProjectMlPredictions } from '../controllers/mlController.js';
import {
  createProjectConversation,
  getProjectConversations,
} from '../controllers/copilotController.js';

const router = Router();

function validateProjectIdParam(req, res, next) {
  parsePositiveIntId(req.params.id, 'project ID');
  next();
}

router.get('/', asyncHandler(listProjects));
router.get('/:id', asyncHandler(getProjectById));
router.post('/', asyncHandler(createProject));
router.put('/:id', asyncHandler(updateProject));
router.delete('/:id', asyncHandler(deleteProject));

// Phase 4: Project-scoped code uploads & analysis history
router.post(
  '/:id/code-uploads',
  validateProjectIdParam,
  uploadCodeZipMiddleware,
  asyncHandler(uploadProjectCodebase)
);
router.get('/:id/code-uploads', asyncHandler(listProjectUploads));
router.get('/:id/analysis-runs', asyncHandler(listProjectAnalysisRuns));
router.get('/:id/ml-predictions', asyncHandler(listProjectMlPredictions));

// Phase 6: Project-scoped AI Copilot conversations
router.post(
  '/:projectId/copilot/conversations',
  asyncHandler(createProjectConversation)
);
router.get(
  '/:projectId/copilot/conversations',
  asyncHandler(getProjectConversations)
);

export default router;
