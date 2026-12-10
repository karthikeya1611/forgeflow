import {
  getAnalyticsOverview,
  getCodeIntelligenceAnalytics,
  getCopilotAnalytics,
  getMlAnalytics,
  getProjectAnalytics,
  getRecentActivityTimeline,
  resolveFilterContext,
} from '../services/analyticsService.js';
import { validateAnalyticsQuery } from '../validators/analyticsValidator.js';

export async function getOverviewAnalytics(req, res) {
  const filters = validateAnalyticsQuery(req.query);
  const data = await getAnalyticsOverview(filters);

  res.status(200).json({
    status: 'ok',
    data,
  });
}

export async function getProjectsAnalyticsHandler(req, res) {
  const filters = validateAnalyticsQuery(req.query);
  const { appliedFilters } = await resolveFilterContext(filters);
  const data = await getProjectAnalytics(appliedFilters);

  res.status(200).json({
    status: 'ok',
    filters: appliedFilters,
    data,
  });
}

export async function getCodeIntelligenceAnalyticsHandler(req, res) {
  const filters = validateAnalyticsQuery(req.query);
  const { appliedFilters } = await resolveFilterContext(filters);
  const data = await getCodeIntelligenceAnalytics(appliedFilters);

  res.status(200).json({
    status: 'ok',
    filters: appliedFilters,
    data,
  });
}

export async function getMlAnalyticsHandler(req, res) {
  const filters = validateAnalyticsQuery(req.query);
  const { appliedFilters } = await resolveFilterContext(filters);
  const data = await getMlAnalytics(appliedFilters);

  res.status(200).json({
    status: 'ok',
    filters: appliedFilters,
    data,
  });
}

export async function getCopilotAnalyticsHandler(req, res) {
  const filters = validateAnalyticsQuery(req.query);
  const { appliedFilters } = await resolveFilterContext(filters);
  const data = await getCopilotAnalytics(appliedFilters);

  res.status(200).json({
    status: 'ok',
    filters: appliedFilters,
    data,
  });
}

export async function getTimelineAnalyticsHandler(req, res) {
  const filters = validateAnalyticsQuery(req.query);
  const { appliedFilters } = await resolveFilterContext(filters);
  const limit = req.query.limit ? Number(req.query.limit) : 15;
  const data = await getRecentActivityTimeline(appliedFilters, limit);

  res.status(200).json({
    status: 'ok',
    filters: appliedFilters,
    count: data.length,
    data,
  });
}
