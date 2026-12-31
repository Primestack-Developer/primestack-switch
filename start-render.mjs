/**
 * start-render.mjs — minimal Render launcher.
 *
 * Runs the dashboard on the external PORT which proxies /api/* to the internal API.
 * The API runs on API_PORT (internal only).
 */
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const RENDER_PORT = process.env.PORT || '9009';        // Render's external port
const API_PORT    = process.env.API_PORT || '9006';    // internal API port
const NODE_ENV    = process.env.NODE_ENV || 'production';

console.log(`[render] Starting platform - API on :${API_PORT}, Dashboard on :${RENDER_PORT}`);

const children = new Set();
let shuttingDown = false;

function die(label, code) {
  if (!shuttingDown) {
    console.error(`[render] ${label} exited with code ${code ?? '?'}`);
    process.exit(code ?? 1);
  }
}

function run(label, cmd, args, env = {}) {
  console.log(`[render] Spawning: ${cmd} ${args.join(' ')}`);
  const p = spawn(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
    shell: process.platform === 'win32',
  });
  p.on('error', (err) => console.error(`[render] ${label} error:`, err));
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
const tsxBin = './node_modules/.bin/tsx';
run('API', 'node', [tsxBin, 'src/server.ts'], { PORT: API_PORT, NODE_ENV });

// 2 — Wait for API health, then start dashboard on Render's external port
let apiReady = false;
for (let i = 0; i < 60; i++) {
  await delay(1000);
  try {
    const r = await fetch(`http://127.0.0.1:${API_PORT}/health`);
    if (r.ok) { apiReady = true; console.log(`[render] API health OK`); break; }
  } catch (e) { /* still starting */ }
}
if (!apiReady) {
  console.warn('[render] API did not respond after 60s — starting dashboard anyway');
}

// 3 — Start dashboard on external port
run('Dashboard', 'node', ['start-dashboard.js'], {
  PORT: RENDER_PORT,
  API_URL: `http://127.0.0.1:${API_PORT}`,
  PRIMESTACK_API_URL: `http://127.0.0.1:${API_PORT}`,
  INTERNAL_API_URL: `http://127.0.0.1:${API_PORT}`,
  NODE_ENV,
});

console.log(`[render] Platform ready — API on :${API_PORT}, Console on :${RENDER_PORT}`);
