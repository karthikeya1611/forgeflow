import { AppError } from '../middleware/errorHandler.js';
import { parsePositiveIntId } from './codeIntelligenceValidator.js';

export const ANALYTICS_RANGE_PRESETS = new Set(['7d', '30d', '90d', 'all', 'custom']);
export const ANALYTICS_BUCKETS = new Set(['day', 'week']);

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseDateParam(rawValue, fieldName, isEndOfRange = false) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return null;
  }

  const trimmed = String(rawValue).trim();
  let parsed;

  if (DATE_ONLY_REGEX.test(trimmed)) {
    parsed = new Date(
      isEndOfRange ? `${trimmed}T23:59:59.999Z` : `${trimmed}T00:00:00.000Z`
    );
  } else {
    parsed = new Date(trimmed);
  }

  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(
      `${fieldName} must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp).`,
      400
    );
  }

  return {
    iso: parsed.toISOString(),
    dateString: trimmed,
    ms: parsed.getTime(),
  };
}

export function validateAnalyticsQuery(query = {}) {
  const rawRange = query.range ? String(query.range).trim().toLowerCase() : '';
  const hasStart =
    query.startDate !== undefined && String(query.startDate).trim() !== '';
  const hasEnd =
    query.endDate !== undefined && String(query.endDate).trim() !== '';

  let range = rawRange || (hasStart || hasEnd ? 'custom' : '30d');
  if (!ANALYTICS_RANGE_PRESETS.has(range)) {
    throw new AppError(
      'range must be one of: 7d, 30d, 90d, all, custom.',
      400
    );
  }

  let projectId = null;
  if (
    query.projectId !== undefined &&
    query.projectId !== null &&
    String(query.projectId).trim() !== '' &&
    String(query.projectId).trim().toLowerCase() !== 'all'
  ) {
    projectId = parsePositiveIntId(query.projectId, 'projectId');
  }

  let bucket = query.bucket ? String(query.bucket).trim().toLowerCase() : '';
  if (bucket && !ANALYTICS_BUCKETS.has(bucket)) {
    throw new AppError('bucket must be one of: day, week.', 400);
  }

  let startParsed = parseDateParam(query.startDate, 'startDate', false);
  let endParsed = parseDateParam(query.endDate, 'endDate', true);

  if (startParsed && endParsed && startParsed.ms > endParsed.ms) {
    throw new AppError('startDate cannot be later than endDate.', 400);
  }

  if (!startParsed && !endParsed && range !== 'all' && range !== 'custom') {
    const now = new Date();
    const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
    const start = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    start.setUTCHours(0, 0, 0, 0);
    startParsed = {
      iso: start.toISOString(),
      dateString: start.toISOString().slice(0, 10),
      ms: start.getTime(),
    };
    endParsed = {
      iso: now.toISOString(),
      dateString: now.toISOString().slice(0, 10),
      ms: now.getTime(),
    };
  }

  if ((startParsed || endParsed) && rawRange === '') {
    range = 'custom';
  }

  if (!bucket) {
    if (range === '90d' || range === 'all') {
      bucket = 'week';
    } else if (startParsed && endParsed) {
      const spanDays = (endParsed.ms - startParsed.ms) / (1000 * 60 * 60 * 24);
      bucket = spanDays > 45 ? 'week' : 'day';
    } else {
      bucket = 'day';
    }
  }

  return {
    range,
    startDate: startParsed ? startParsed.iso : null,
    endDate: endParsed ? endParsed.iso : null,
    projectId,
    bucket,
  };
}
