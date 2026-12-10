import { AppError } from '../middleware/errorHandler.js';

export const FINDING_SEVERITIES = ['ERROR', 'WARNING', 'INFO'];

const FINDING_SORT_COLUMNS = {
  severity: `CASE severity WHEN 'ERROR' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END`,
  file_path: 'file_path',
  start_line: 'start_line',
  rule_id: 'rule_id',
};

const SORT_DIRECTIONS = {
  asc: 'ASC',
  desc: 'DESC',
};

export function parsePositiveIntId(rawId, label = 'ID') {
  const stringId = String(rawId ?? '').trim();
  if (!/^\d+$/.test(stringId)) {
    throw new AppError(
      `Invalid ${label}. Expected a positive integer.`,
      400
    );
  }
  const id = Number(stringId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new AppError(
      `Invalid ${label}. Expected a positive integer.`,
      400
    );
  }
  return id;
}

export function validateFindingsQuery(query) {
  const errors = [];

  let severity = null;
  if (query.severity !== undefined && String(query.severity).trim() !== '') {
    const normalized = String(query.severity).trim().toUpperCase();
    if (normalized !== 'ALL') {
      if (!FINDING_SEVERITIES.includes(normalized)) {
        errors.push(
          `severity must be one of: ${FINDING_SEVERITIES.join(', ')}`
        );
      } else {
        severity = normalized;
      }
    }
  }

  let search = null;
  if (query.search !== undefined && String(query.search).trim() !== '') {
    search = String(query.search).trim().slice(0, 120);
  }

  let sortBy = 'severity';
  if (query.sortBy !== undefined && String(query.sortBy).trim() !== '') {
    const key = String(query.sortBy).trim();
    if (!FINDING_SORT_COLUMNS[key]) {
      errors.push(
        `sortBy must be one of: ${Object.keys(FINDING_SORT_COLUMNS).join(', ')}`
      );
    } else {
      sortBy = key;
    }
  }

  let sortOrder = 'ASC';
  if (query.sortOrder !== undefined && String(query.sortOrder).trim() !== '') {
    const dir = String(query.sortOrder).trim().toLowerCase();
    if (!SORT_DIRECTIONS[dir]) {
      errors.push('sortOrder must be asc or desc');
    } else {
      sortOrder = SORT_DIRECTIONS[dir];
    }
  }

  if (errors.length > 0) {
    throw new AppError('Invalid query parameters.', 400, errors);
  }

  return {
    severity,
    search,
    sortSql: FINDING_SORT_COLUMNS[sortBy],
    sortOrder,
  };
}
