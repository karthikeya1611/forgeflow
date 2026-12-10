import { env } from '../config/env.js';
import { checkDatabaseConnection } from '../db/pool.js';

/**
 * Health check controller reporting backend availability and PostgreSQL status.
 */
export async function getHealthStatus(req, res) {
  const dbHealth = await checkDatabaseConnection();

  res.status(200).json({
    status: 'ok',
    service: 'ForgeFlow Backend',
    message: 'ForgeFlow backend is running.',
    environment: env.nodeEnv,
    backend: {
      status: 'running',
    },
    database: {
      status: dbHealth.connected ? 'connected' : 'disconnected',
      ...(dbHealth.reason ? { message: dbHealth.reason } : {}),
    },
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime() * 100) / 100,
  });
}
