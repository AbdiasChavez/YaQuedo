const cfg = require('./config');

function headers(req, res, next) {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://*.fbcdn.net https://*.facebook.com",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    req.path === '/panel' ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', req.path === '/panel' ? 'SAMEORIGIN' : 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/') || req.path.startsWith('/webhooks/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

const buckets = new Map();
function hit(key, max, windowMs) {
  const t = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= t) {
    b = { n: 0, reset: t + windowMs };
    buckets.set(key, b);
  }
  b.n += 1;
  return { ok: b.n <= max, retry: Math.ceil((b.reset - t) / 1000) };
}
setInterval(() => {
  const t = Date.now();
  for (const [k, b] of buckets) if (b.reset <= t) buckets.delete(k);
}, 60000).unref();

function limit(name, max, windowMs, keyFn = (req) => req.ip) {
  return (req, res, next) => {
    const r = hit(`${name}:${keyFn(req)}`, max, windowMs);
    if (r.ok) return next();
    res.setHeader('Retry-After', String(r.retry));
    res.status(429).json({ error: 'Demasiadas solicitudes. Intenta de nuevo en un momento.' });
  };
}

const failures = new Map();
function loginGuard(ip) {
  const f = failures.get(ip);
  if (f && f.until > Date.now()) return Math.ceil((f.until - Date.now()) / 1000);
  return 0;
}
function loginFailed(ip) {
  const f = failures.get(ip) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= 5) f.until = Date.now() + Math.min(60 * 60000, 2 ** (f.n - 5) * 60000);
  failures.set(ip, f);
}
const loginOk = (ip) => failures.delete(ip);

function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  const host = req.get('host');
  if (origin) {
    try {
      if (new URL(origin).host === host) return next();
    } catch {}
    return res.status(403).json({ error: 'Origen no permitido' });
  }
  if (req.get('sec-fetch-site') && req.get('sec-fetch-site') !== 'same-origin') return res.status(403).json({ error: 'Origen no permitido' });
  next();
}

const streams = new Map();
function streamLimit(max) {
  return (req, res, next) => {
    const n = streams.get(req.ip) || 0;
    if (n >= max) return res.status(429).end();
    streams.set(req.ip, n + 1);
    req.on('close', () => {
      const m = (streams.get(req.ip) || 1) - 1;
      if (m <= 0) streams.delete(req.ip);
      else streams.set(req.ip, m);
    });
    next();
  };
}

const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const int = (v, min, max) => {
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Valor fuera de rango (${min}–${max})`);
  return n;
};
const money = (v) => {
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n) || n <= 0 || n > 1000000) throw new Error('Precio inválido');
  return n;
};

function maskPhone(p) {
  return p ? '••• ••• ' + String(p).slice(-4) : p;
}
function maskAddress(a) {
  if (!a) return a;
  if (/recoj/i.test(a)) return a;
  return a.slice(0, 4) + '… (oculto en la demo)';
}

module.exports = { headers, limit, loginGuard, loginFailed, loginOk, sameOrigin, streamLimit, str, int, money, maskPhone, maskAddress, cfg };
