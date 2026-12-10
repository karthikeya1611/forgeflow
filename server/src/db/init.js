import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import pool from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function loadMigrationFiles() {
  const migrationsDir = path.join(__dirname, 'migrations');
  try {
    const entries = await readdir(migrationsDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => entry.name)
      .sort()
      .map((filename) => path.join(migrationsDir, filename));
  } catch (err) {
    if (err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function initializeDatabase() {
  if (!env.databaseUrl) {
    console.error(
      'Database initialization aborted: DATABASE_URL is not set in server/.env.'
    );
    process.exitCode = 1;
    return;
  }

  if (env.databaseUrl.includes('YOUR_PASSWORD')) {
    console.error(
      'Database initialization aborted: replace YOUR_PASSWORD in server/.env with your PostgreSQL password.'
    );
    process.exitCode = 1;
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(env.databaseUrl);
  } catch {
    console.error(
      'Database initialization aborted: DATABASE_URL is not a valid postgresql:// URI (remove any extra command text such as "psql" or quotes).'
    );
    process.exitCode = 1;
    return;
  }

  const targetHost = parsedUrl.hostname || '(missing)';
  const targetDb = parsedUrl.pathname.replace(/^\/+/, '') || '(default)';
  console.log(
    `[DB Init] DATABASE_URL exists: true | Host: ${targetHost} | Database: ${targetDb} | SSL enabled: ${env.databaseSsl}`
  );

  if (!parsedUrl.hostname || parsedUrl.hostname === 'base') {
    console.error(
      'Database initialization aborted: invalid PostgreSQL hostname extracted from DATABASE_URL.'
    );
    process.exitCode = 1;
    return;
  }

  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = await readFile(schemaPath, 'utf8');
  const migrationFiles = await loadMigrationFiles();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(schemaSql);
    for (const migrationPath of migrationFiles) {
      const migrationSql = await readFile(migrationPath, 'utf8');
      await client.query(migrationSql);
    }
    await client.query('COMMIT');
    console.log(
      `ForgeFlow database schema initialized successfully (${migrationFiles.length} migration(s) applied).`
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Database initialization failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

initializeDatabase();
