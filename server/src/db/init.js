import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import pool, { hasPlaceholderPassword } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REQUIRED_TABLES = [
  'analysis_findings',
  'analysis_runs',
  'code_uploads',
  'copilot_conversations',
  'copilot_messages',
  'ml_predictions',
  'projects',
];

function classifyDbError(err) {
  const code = err?.code || '';
  const msg = String(err?.message || '');
  if (code === '28P01' || /password authentication failed/i.test(msg)) {
    return 'authentication_failed (PostgreSQL rejected the username or password; rotate/verify password without placeholder text)';
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'host_not_found (DNS resolution failed for database host)';
  }
  if (code === 'ECONNREFUSED') {
    return 'connection_refused (database server is not reachable at host/port)';
  }
  if (code === '3D000') {
    return 'database_not_found (target database does not exist)';
  }
  if (/ssl|tls|certificate|pg_hba\.conf/i.test(msg)) {
    return 'ssl_tls_error (SSL/TLS handshake or pg_hba configuration failed; ensure DATABASE_SSL=true)';
  }
  if (/timeout/i.test(msg) || code === 'ETIMEDOUT') {
    return 'connection_timeout (network or Neon wake-up timed out)';
  }
  return `connection_error (${code || 'UNKNOWN'})`;
}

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
      'Database initialization aborted: DATABASE_URL is not configured.'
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

  if (hasPlaceholderPassword(env.databaseUrl)) {
    console.error(
      'Database initialization aborted: DATABASE_URL contains a missing or placeholder password.'
    );
    process.exitCode = 1;
    return;
  }

  // Phase 3: Test actual database authentication BEFORE running schema/migrations
  let authClient;
  try {
    authClient = await pool.connect();
    await authClient.query('SELECT 1');
    console.log('[DB Init] Authentication check: PASSED (SELECT 1).');
  } catch (err) {
    const category = classifyDbError(err);
    console.error(`[DB Init] Authentication check FAILED -> Category: ${category}`);
    console.error(`[DB Init] Detail: ${err.message}`);
    process.exitCode = 1;
    await pool.end();
    return;
  } finally {
    if (authClient) authClient.release();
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

    const tablesRes = await client.query(
      `
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
        ORDER BY table_name
      `
    );
    const existingTables = tablesRes.rows.map((r) => r.table_name);
    const missingTables = REQUIRED_TABLES.filter(
      (t) => !existingTables.includes(t)
    );
    console.log(
      `[DB Init] Required tables verified (${REQUIRED_TABLES.length - missingTables.length}/${REQUIRED_TABLES.length}): ${existingTables.join(', ')}`
    );
    if (missingTables.length > 0) {
      console.error(`[DB Init] Missing expected tables: ${missingTables.join(', ')}`);
      process.exitCode = 1;
      return;
    }

    const colRes = await client.query(
      `
        SELECT table_name, COUNT(*)::int AS column_count
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = ANY($1::text[])
        GROUP BY table_name
        ORDER BY table_name
      `,
      [REQUIRED_TABLES]
    );
    const fkRes = await client.query(
      `
        SELECT COUNT(*)::int AS fk_count
        FROM information_schema.table_constraints
        WHERE table_schema = 'public'
          AND constraint_type = 'FOREIGN KEY'
      `
    );
    const accessCounts = {};
    for (const tableName of REQUIRED_TABLES) {
      const cnt = await client.query(`SELECT COUNT(*)::int AS n FROM ${tableName}`);
      accessCounts[tableName] = cnt.rows[0].n;
    }
    console.log(
      `[DB Init] Schema verified: columns=${colRes.rows.map((r) => `${r.table_name}(${r.column_count})`).join(', ')} | foreign_keys=${fkRes.rows[0].fk_count} | accessible=true`
    );
    console.log(`[DB Init] Row counts: ${JSON.stringify(accessCounts)}`);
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
