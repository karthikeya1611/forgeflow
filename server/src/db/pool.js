import pg from 'pg';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const { Pool } = pg;

export function hasPlaceholderPassword(url) {
  if (!url) return false;
  if (
    /YOUR_PASSWORD|YOUR-PASSWORD|<password>|\[YOUR-PASSWORD\]|\[password\]/i.test(
      url
    )
  ) {
    return true;
  }
  try {
    const parsed = new URL(url);
    const isLocal =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (!isLocal && (!parsed.password || /^\*{3,}$/.test(parsed.password))) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function hasUsableDatabaseUrl(url) {
  if (!url) return false;
  return !hasPlaceholderPassword(url);
}

const pool = new Pool({
  connectionString: hasUsableDatabaseUrl(env.databaseUrl)
    ? env.databaseUrl
    : undefined,
  ...(env.databaseSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

export function isDatabaseConfigured() {
  return hasUsableDatabaseUrl(env.databaseUrl);
}

export async function query(text, params = []) {
  if (!hasUsableDatabaseUrl(env.databaseUrl)) {
    throw new AppError(
      'PostgreSQL credentials are not configured in server/.env.',
      503
    );
  }
  return pool.query(text, params);
}

export async function checkDatabaseConnection() {
  if (!env.databaseUrl) {
    return {
      connected: false,
      reason: 'DATABASE_URL is not configured.',
    };
  }

  if (env.databaseUrl.includes('YOUR_PASSWORD')) {
    return {
      connected: false,
      reason:
        'DATABASE_URL in server/.env still contains the YOUR_PASSWORD placeholder.',
    };
  }

  try {
    await pool.query('SELECT 1');
    return {
      connected: true,
    };
  } catch (err) {
    return {
      connected: false,
      reason:
        err.code === '28P01'
          ? 'PostgreSQL authentication failed. Verify DATABASE_URL credentials in server/.env.'
          : err.code === 'ECONNREFUSED'
            ? 'Unable to reach the configured PostgreSQL server.'
            : 'Database connectivity check failed.',
    };
  }
}

export default pool;
