// Stands in for api.hammerhead.io while the plugin runs under `trek-plugin dev`: it hands out
// tokens and keeps routes in memory. Every call is logged, so a test shows what the plugin sent.
import http from 'node:http';

const port = Number(process.env.STUB_PORT || 4318);
const routes = new Map();
let next = 1;

const send = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? {}));

http
  .createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const url = new URL(req.url, 'http://stub');
      console.log(`[hammerhead] ${req.method} ${url.pathname}${url.search}`);
      if (url.pathname === '/v1/auth/oauth/token') {
        const form = new URLSearchParams(body);
        // The guide's check, answered the way Hammerhead does: an unknown Client ID or redirect URL
        // first, then a wrong secret, and a made-up code last.
        if (form.get('code') === 'connection-check') {
          const known = form.get('client_id') === 'dev-id' && /^https?:\/\/[^/]+\/api\/plugins\/send-to-karoo\/callback$/.test(form.get('redirect_uri') || '');
          if (!known) return send(res, 401, { message: 'invalid_auth_request' });
          if (form.get('client_secret') !== 'dev-secret') return send(res, 401, { error: 'invalid_client', error_description: 'Client authentication failed' });
          return send(res, 401, { error: 'invalid_token_request' });
        }
        return send(res, 200, { access_token: `tok-${Date.now()}`, refresh_token: 'ref', expires_in: 3600 });
      }
      if (req.method === 'GET' && url.pathname === '/v1/api/routes') {
        return send(res, 200, { totalPages: 1, data: [...routes.keys()].map((id) => ({ id })) });
      }
      if (req.method === 'POST' && url.pathname === '/v1/api/routes/file') {
        const id = `r-${next++}`;
        routes.set(id, body.length);
        return send(res, 201, { id });
      }
      const route = /^\/v1\/api\/routes\/([^/]+)(\/file)?$/.exec(url.pathname);
      if (route && !routes.has(route[1])) return send(res, 404);
      if (route && req.method === 'PUT') {
        routes.set(route[1], body.length);
        return send(res, 200, { id: route[1] });
      }
      if (route && req.method === 'DELETE') {
        routes.delete(route[1]);
        return send(res, 204);
      }
      return send(res, 404);
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`[hammerhead] stand-in on http://127.0.0.1:${port}`));
