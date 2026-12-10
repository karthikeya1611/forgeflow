import { query } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import { cleanupProjectStorage } from '../services/storageService.js';
import {
  parseProjectId,
  validateCreateProject,
  validateProjectListQuery,
  validateUpdateProject,
} from '../validators/projectValidator.js';

const PROJECT_COLUMNS = `
  id,
  name,
  description,
  status,
  primary_language,
  repository_url,
  created_at,
  updated_at
`;

export async function listProjects(req, res) {
  const { status, search, sortBy, sortOrder } = validateProjectListQuery(
    req.query
  );

  const conditions = [];
  const params = [];

  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`);
    conditions.push(`name ILIKE $${params.length}`);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sql = `
    SELECT ${PROJECT_COLUMNS}
    FROM projects
    ${whereClause}
    ORDER BY ${sortBy} ${sortOrder}, id DESC
  `;

  const result = await query(sql, params);

  res.status(200).json({
    status: 'ok',
    count: result.rowCount,
    data: result.rows,
  });
}

export async function getProjectById(req, res) {
  const id = parseProjectId(req.params.id);

  const result = await query(
    `SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = $1`,
    [id]
  );

  if (result.rowCount === 0) {
    throw new AppError('Project not found.', 404);
  }

  res.status(200).json({
    status: 'ok',
    data: result.rows[0],
  });
}

export async function createProject(req, res) {
  const payload = validateCreateProject(req.body);

  const result = await query(
    `
      INSERT INTO projects (
        name,
        description,
        status,
        primary_language,
        repository_url
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING ${PROJECT_COLUMNS}
    `,
    [
      payload.name,
      payload.description,
      payload.status,
      payload.primary_language,
      payload.repository_url,
    ]
  );

  res.status(201).json({
    status: 'ok',
    message: 'Project created successfully.',
    data: result.rows[0],
  });
}

export async function updateProject(req, res) {
  const id = parseProjectId(req.params.id);
  const payload = validateUpdateProject(req.body);

  const updates = [];
  const params = [];

  for (const [column, value] of Object.entries(payload)) {
    params.push(value);
    updates.push(`${column} = $${params.length}`);
  }

  params.push(id);

  const result = await query(
    `
      UPDATE projects
      SET ${updates.join(', ')}, updated_at = NOW()
      WHERE id = $${params.length}
      RETURNING ${PROJECT_COLUMNS}
    `,
    params
  );

  if (result.rowCount === 0) {
    throw new AppError('Project not found.', 404);
  }

  res.status(200).json({
    status: 'ok',
    message: 'Project updated successfully.',
    data: result.rows[0],
  });
}

export async function deleteProject(req, res) {
  const id = parseProjectId(req.params.id);

  const result = await query(
    `DELETE FROM projects WHERE id = $1 RETURNING id`,
    [id]
  );

  if (result.rowCount === 0) {
    throw new AppError('Project not found.', 404);
  }

  await cleanupProjectStorage(id);

  res.status(200).json({
    status: 'ok',
    message: 'Project deleted successfully.',
    data: { id: result.rows[0].id },
  });
}
