/**
 * start-render.mjs — minimal Render launcher.
 *
 * Starts the Fastify API on API_PORT (internal), then the dashboard console
 * on PORT (the port Render routes external HTTPS traffic to). The dashboard
 * proxies /api/* to the API and serves the operator console on the same port.
 */
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const RENDER_PORT = process.env.PORT || '10000';        // Render's external port
const API_PORT    = process.env.API_PORT || '9006';      // internal API port
const NODE_ENV    = process.env.NODE_ENV || 'production';

// Tell the dashboard where to proxy API calls
process.env.PRIMESTACK_API_URL = `http://127.0.0.1:${API_PORT}`;
process.env.INTERNAL_API_URL   = `http://127.0.0.1:${API_PORT}`;
process.env.API_PORT            = API_PORT;

const children = new Set();
let   shuttingDown = false;

function die(label, code) {
  if (!shuttingDown) {
    console.error(`[render] ${label} exited with code ${code ?? '?'}`);
    process.exit(code ?? 1);
  }
}

function run(label, cmd, args, env = {}) {
  const p = spawn(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  p.on('exit', (code) => die(label, code));
  children.add(p);
  console.log(`[render] ${label} started (pid ${p.pid})`);
  return p;
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    shuttingDown = true;
    for (const p of children) { try { p.kill(); } catch {} }
  });
}

// 1 — Start Fastify API on the internal port
// Use tsx via node --require (CommonJS loader) or --import (ESM)
// Node 24 supports --import for ESM modules
run('API (tsx)', process.execPath, ['--import', 'tsx/esm', 'src/server.ts'], { PORT: API_PORT, NODE_ENV });

// 2 — Wait for API health, then start dashboard on Render's external port
let apiReady = false;
for (let i = 0; i < 60; i++) {
  await delay(1000);
  try {
    const r = await fetch(`http://127.0.0.1:${API_PORT}/health`);
    if (r.ok) { apiReady = true; break; }
  } catch { /* still starting */ }
}
if (!apiReady) {
  console.warn('[render] API did not respond after 60s — starting dashboard anyway');
}

run('Dashboard', 'node', ['start-dashboard.js'], {
  PORT: RENDER_PORT,
  API_URL: `http://127.0.0.1:${API_PORT}`,
  PRIMESTACK_API_URL: `http://127.0.0.1:${API_PORT}`,
  INTERNAL_API_URL:   `http://127.0.0.1:${API_PORT}`,
  NODE_ENV,
});

console.log(`[render] Platform ready — API on :${API_PORT}, Console on :${RENDER_PORT}`);
