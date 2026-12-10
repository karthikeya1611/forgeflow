import { AppError } from '../middleware/errorHandler.js';

export const PROJECT_STATUSES = [
  'planning',
  'in_progress',
  'completed',
  'on_hold',
];

const SORT_COLUMNS = {
  updated_at: 'updated_at',
  created_at: 'created_at',
  name: 'name',
  status: 'status',
};

const SORT_DIRECTIONS = {
  asc: 'ASC',
  desc: 'DESC',
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseProjectId(rawId) {
  const stringId = String(rawId ?? '').trim();
  if (!/^\d+$/.test(stringId)) {
    throw new AppError('Invalid project ID. Expected a positive integer.', 400);
  }
  const id = Number(stringId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new AppError('Invalid project ID. Expected a positive integer.', 400);
  }
  return id;
}

export function validateProjectListQuery(query) {
  const errors = [];

  let status = null;
  if (query.status !== undefined && String(query.status).trim() !== '') {
    const normalized = String(query.status).trim();
    if (normalized !== 'all') {
      if (!PROJECT_STATUSES.includes(normalized)) {
        errors.push(
          `status must be one of: ${PROJECT_STATUSES.join(', ')}`
        );
      } else {
        status = normalized;
      }
    }
  }

  let search = null;
  if (query.search !== undefined && String(query.search).trim() !== '') {
    search = String(query.search).trim().slice(0, 120);
  }

  let sortBy = 'updated_at';
  if (query.sortBy !== undefined && String(query.sortBy).trim() !== '') {
    const key = String(query.sortBy).trim();
    if (!SORT_COLUMNS[key]) {
      errors.push(
        `sortBy must be one of: ${Object.keys(SORT_COLUMNS).join(', ')}`
      );
    } else {
      sortBy = SORT_COLUMNS[key];
    }
  }

  let sortOrder = 'DESC';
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

  return { status, search, sortBy, sortOrder };
}

function validateSharedFields(body, { isCreate }) {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object.', 400);
  }

  const errors = [];
  const data = {};

  if (isCreate || body.name !== undefined) {
    if (typeof body.name !== 'string') {
      errors.push('name must be a string.');
    } else {
      const trimmed = body.name.trim();
      if (!trimmed) {
        errors.push('name is required and cannot be empty.');
      } else if (trimmed.length > 120) {
        errors.push('name must be 120 characters or fewer.');
      } else {
        data.name = trimmed;
      }
    }
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string') {
      errors.push('description must be a string.');
    } else if (body.description.length > 2000) {
      errors.push('description must be 2000 characters or fewer.');
    } else {
      data.description = body.description.trim();
    }
  } else if (isCreate) {
    data.description = '';
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !PROJECT_STATUSES.includes(body.status.trim())) {
      errors.push(
        `status must be one of: ${PROJECT_STATUSES.join(', ')}.`
      );
    } else {
      data.status = body.status.trim();
    }
  } else if (isCreate) {
    data.status = 'planning';
  }

  if (body.primary_language !== undefined) {
    if (typeof body.primary_language !== 'string') {
      errors.push('primary_language must be a string.');
    } else {
      const trimmed = body.primary_language.trim();
      if (trimmed.length > 60) {
        errors.push('primary_language must be 60 characters or fewer.');
      } else {
        data.primary_language = trimmed || 'Unspecified';
      }
    }
  } else if (isCreate) {
    data.primary_language = 'Unspecified';
  }

  if (body.repository_url !== undefined) {
    if (body.repository_url === null) {
      data.repository_url = null;
    } else if (typeof body.repository_url !== 'string') {
      errors.push('repository_url must be a string or null.');
    } else {
      const trimmed = body.repository_url.trim();
      if (!trimmed) {
        data.repository_url = null;
      } else if (!isValidHttpUrl(trimmed)) {
        errors.push('repository_url must be a valid http or https URL.');
      } else {
        data.repository_url = trimmed;
      }
    }
  } else if (isCreate) {
    data.repository_url = null;
  }

  if (!isCreate && Object.keys(data).length === 0 && errors.length === 0) {
    errors.push('At least one project field must be provided for update.');
  }

  if (errors.length > 0) {
    throw new AppError('Validation failed.', 400, errors);
  }

  return data;
}

export function validateCreateProject(body) {
  return validateSharedFields(body, { isCreate: true });
}

export function validateUpdateProject(body) {
  return validateSharedFields(body, { isCreate: false });
}
