import { env } from './config/env.js';
import app from './app.js';
import pool, { checkDatabaseConnection } from './db/pool.js';
import { getAiProviderStatus } from './services/aiProviderService.js';
import { getMlHealthStatus } from './services/mlPredictionService.js';

const server = app.listen(env.port, async () => {
  console.log(
    `ForgeFlow server listening on http://localhost:${env.port} (${env.nodeEnv})`
  );

  try {
    const [dbHealth, mlHealth] = await Promise.all([
      checkDatabaseConnection(),
      getMlHealthStatus(),
    ]);
    const aiHealth = getAiProviderStatus();

    console.log(
      `[Startup] PostgreSQL=${dbHealth.connected ? 'connected' : `disconnected (${dbHealth.reason})`} | ML=${mlHealth.available ? `ready (v${mlHealth.modelVersion})` : 'unavailable'} | Copilot=${aiHealth.configured ? `configured (${aiHealth.model})` : 'unconfigured'}`
    );
    if (env.nodeEnv === 'production' && !env.hasExplicitClientOrigin) {
      console.warn(
        '[Startup][CORS] CLIENT_ORIGIN is not set in production; cross-origin browser requests will be rejected.'
      );
    }
  } catch (err) {
    console.warn(`[Startup] Diagnostic check warning: ${err.message}`);
  }
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Shutdown] Received ${signal}; closing HTTP server and PostgreSQL pool...`);

  server.close(async () => {
    try {
      await pool.end();
      console.log('[Shutdown] PostgreSQL pool closed cleanly.');
      process.exit(0);
    } catch (err) {
      console.error('[Shutdown] Error closing pool:', err.message);
      process.exit(1);
    }
  });

  setTimeout(() => {
    console.error('[Shutdown] Forced exit after timeout.');
    process.exit(1);
  }, 8000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
