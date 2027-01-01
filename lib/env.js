// Loads a local .env file when there is one, so the app starts the same way everywhere:
// on a laptop (key in .env) and on a host that sets GEMINI_API_KEY itself (no .env at all).
// Imported first in server.js, before anything reads process.env.

import { fileURLToPath } from 'node:url';

try {
  process.loadEnvFile?.(fileURLToPath(new URL('../.env', import.meta.url)));
} catch {
  // No .env file: the host provides the settings.
}
