import { parseOrigins } from './settings.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'x-real-ip', 'cf-connecting-ip'];

function hostname(value) {
  try {
    return new URL(`http://${value}`).hostname;
  } catch {
    return '';
  }
}

// The control panel and its API answer only to a browser on this computer: no tunnels, proxies or other sites.
export function isLocalRequest(req) {
  if (!LOOPBACK.has(req.socket.remoteAddress)) return false;
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return false;
  if (!LOCAL_HOSTS.has(hostname(req.headers.host))) return false;
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }
    if (!LOCAL_HOSTS.has(parsed.hostname)) return false;
  }
  const site = req.headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

export function localOnly(req, res, next) {
  if (isLocalRequest(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'The control panel is available only on this computer.' });
  res.status(403).type('text').send('The control panel is available only on this computer.');
}

export function frameAncestors(allowed) {
  const origins = allowed ? parseOrigins(allowed) : [];
  return origins.length ? `frame-ancestors 'self' chrome-extension: ${origins.join(' ')}` : 'frame-ancestors *';
}

export function securityHeaders({ widget = false, frames = '' } = {}) {
  return (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    const policy = [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      widget ? frameAncestors(typeof frames === 'function' ? frames() : frames) : "frame-ancestors 'self'",
    ];
    res.set('Content-Security-Policy', policy.join('; '));
    next();
  };
}

export class RateLimiter {
  constructor({ limit, windowMs, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.hits = new Map();
  }

  allow(key) {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10000) {
      for (const [k, times] of this.hits) if (!times.some((t) => now - t < this.windowMs)) this.hits.delete(k);
    }
    return true;
  }
}
