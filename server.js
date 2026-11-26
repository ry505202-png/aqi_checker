import { readRuntimeConfig } from './src/config/appConfig.js';
import { createApp } from './src/server/app.js';

/**
 * Default HTTP port used when PORT environment variable is unset.
 * @type {number}
 */
export const DEFAULT_PORT = readRuntimeConfig().port;

/**
 * Create the application HTTP server instance.
 * @param {object} [options] - Optional server configuration overrides.
 * @returns {import('node:http').Server} HTTP server.
 */
export function createAppServer(options = {}) {
  return createApp(options);
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('server.js')
) {
  const { port } = readRuntimeConfig();
  const server = createAppServer();
  server.listen(port, () => {
    process.stdout.write(`Winter Smog Assistant listening on http://localhost:${port}\n`);
  });
}
