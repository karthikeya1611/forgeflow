import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  getCodeIntelligenceAnalyticsHandler,
  getCopilotAnalyticsHandler,
  getMlAnalyticsHandler,
  getOverviewAnalytics,
  getProjectsAnalyticsHandler,
  getTimelineAnalyticsHandler,
} from '../controllers/analyticsController.js';

const router = Router();

router.get('/overview', asyncHandler(getOverviewAnalytics));
router.get('/projects', asyncHandler(getProjectsAnalyticsHandler));
router.get('/code-intelligence', asyncHandler(getCodeIntelligenceAnalyticsHandler));
router.get('/ml', asyncHandler(getMlAnalyticsHandler));
router.get('/copilot', asyncHandler(getCopilotAnalyticsHandler));
router.get('/timeline', asyncHandler(getTimelineAnalyticsHandler));

export default router;
