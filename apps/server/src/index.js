import { ENV } from './config/env.js';
import { createApp } from './app.js';
import { closeDatabase } from './database/client.js';
import { initializeSuperAdminFromEnv } from './services/authService.js';

export async function startServer() {
  await initializeSuperAdminFromEnv().catch((err) => {
    console.error('[SuperAdmin Bootstrap] Startup initialization error:', err?.code || err?.name || 'Error');
  });

  const app = createApp();
  const server = app.listen(ENV.PORT, ENV.HOST, () => {
    console.log(`HF Studio Express server listening at http://${ENV.HOST}:${ENV.PORT}`);
  });

  // Bound HTTP request/header lifetimes to protect against slowloris and hung connections
  server.requestTimeout = 30_000;
  server.headersTimeout = 35_000;
  server.keepAliveTimeout = 65_000;

  let shuttingDown = false;
  const shutdown = (signal = 'SIGTERM', exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;

    const forceTimer = setTimeout(() => {
      try {
        closeDatabase();
      } catch {
        // Ignore close errors during forced shutdown
      }
      process.exit(exitCode || 1);
    }, 10_000);
    if (typeof forceTimer.unref === 'function') {
      forceTimer.unref();
    }

    server.close(() => {
      clearTimeout(forceTimer);
      try {
        closeDatabase();
      } catch {
        // Ignore close errors during graceful shutdown
      }
      process.exit(exitCode);
    });

    if (signal === 'uncaughtException' && typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
  };

  process.once('SIGINT', () => shutdown('SIGINT', 0));
  process.once('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('unhandledRejection', (reason) => {
    const label = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    console.error('[HF Studio] Unhandled promise rejection:', label);
  });
  process.once('uncaughtException', (err) => {
    console.error('[HF Studio] Uncaught exception:', err?.name || 'Error', err?.message || 'Unknown error');
    shutdown('uncaughtException', 1);
  });

  return server;
}
