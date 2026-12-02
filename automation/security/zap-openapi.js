/* eslint-disable */
// Builds a minimal OpenAPI 3 spec for the OWASP ZAP API scan by walking the
// built backend's Express router stack. The backend has no hand-written spec,
// and route files mount under prefixes set in server.ts, so reading the live
// router is the only accurate source.
//
// CI only: requiring dist/server.js boots the app (DB connect, listen), so run
// it with the CI env and a spare PORT. The script exits right after the routes
// are read.
//
// Usage: PORT=5055 node automation/security/zap-openapi.js <backend dir> <out.json>
const path = require('path');
const fs = require('fs');

const backendDir = path.resolve(process.argv[2] || 'backend');
const outFile = path.resolve(process.argv[3] || 'openapi.json');

// Routes that would end the scan's session or wipe the scan's own account.
// ZAP's active scan replays every operation many times.
const EXCLUDE = [
  /\/auth\/logout/,
  /\/auth\/change-password/,
  /\/auth\/forgot-password/,
  /\/auth\/refresh/,
  /\/hotels\/reset/,
  /\/seed\b/,
];

const app = require(path.join(backendDir, 'dist', 'server.js')).default;

function mountPath(layer) {
  if (layer.regexp && layer.regexp.fast_slash) return '';
  const src = layer.regexp && layer.regexp.source;
  if (!src) return '';
  const m = src.match(/^\^((?:\\\/[^?\\(]+|\\\/\(\?:\(\[\^\\\/\]\+\?\)\))*)\\\/\?\(\?=\\\/\|\$\)$/);
  if (!m) return null; // regex mounts we can't turn into a path
  let i = 0;
  return m[1]
    .replace(/\\\/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `/:${(layer.keys[i++] || {}).name || 'param'}`)
    .replace(/\\\//g, '/')
    .replace(/\\(.)/g, '$1');
}

const ops = new Map(); // path -> Set(methods)
function walk(stack, prefix) {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        if (typeof p !== 'string') continue;
        const full = (prefix + p).replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
        const methods = Object.keys(layer.route.methods).filter((m) => m !== '_all');
        if (!ops.has(full)) ops.set(full, new Set());
        methods.forEach((m) => ops.get(full).add(m));
      }
    } else if (layer.name === 'router' && layer.handle && layer.handle.stack) {
      const mp = mountPath(layer);
      if (mp === null) continue;
      walk(layer.handle.stack, prefix + mp);
    }
  }
}
walk(app._router.stack, '');

const spec = {
  openapi: '3.0.3',
  info: { title: 'DinePOS API (generated for ZAP)', version: '1.0.0' },
  servers: [{ url: 'http://localhost:5000' }],
  paths: {},
};
let count = 0;
for (const [p, methods] of [...ops.entries()].sort()) {
  if (!p.startsWith('/api/') || EXCLUDE.some((re) => re.test(p))) continue;
  const params = [];
  const oapiPath = p.replace(/:([A-Za-z0-9_]+)\??/g, (_, name) => {
    params.push({ name, in: 'path', required: true, schema: { type: 'string', example: '000000000000000000000000' } });
    return `{${name}}`;
  });
  const item = {};
  for (const m of methods) {
    const op = { responses: { default: { description: 'any' } } };
    if (params.length) op.parameters = params;
    if (['post', 'put', 'patch'].includes(m)) {
      op.requestBody = { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string', example: 'zap' } } } } } };
    }
    item[m] = op;
    count++;
  }
  spec.paths[oapiPath] = item;
}

fs.writeFileSync(outFile, JSON.stringify(spec, null, 2));
console.log(`[zap-openapi] ${Object.keys(spec.paths).length} paths, ${count} operations -> ${outFile}`);
process.exit(0);
