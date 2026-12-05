const crypto = require('crypto');

const env = process.env;
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const prod = env.NODE_ENV === 'production' || !!env.RENDER;
const mock = !env.PEY_API_KEY || env.PEY_MODE === 'mock';
const random = () => crypto.randomBytes(32).toString('base64');

const adminPassword = env.ADMIN_PASSWORD || (prod ? '' : 'demo');
const webhookSecret = env.PEY_WEBHOOK_SECRET || (mock ? 'whsec_' + random() : '');

const warnings = [];
if (!adminPassword) warnings.push('ADMIN_PASSWORD no está configurada: el panel está deshabilitado.');
else if (prod && (adminPassword.length < 12 || adminPassword === 'demo')) warnings.push('ADMIN_PASSWORD es débil: usa al menos 12 caracteres.');
if (!webhookSecret) warnings.push('PEY_WEBHOOK_SECRET no está configurada: los pagos no se pueden confirmar.');
if (env.META_PAGE_TOKEN && !env.META_APP_SECRET) warnings.push('META_APP_SECRET no está configurada: Messenger rechaza todos los eventos.');
if (prod && (!env.DEMO_CODE || env.DEMO_CODE === 'yaquedo')) warnings.push('DEMO_CODE usa el valor público por defecto: cámbialo antes de la evaluación.');

module.exports = {
  prod,
  warnings,
  port: num(env.PORT, 3000),
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || 'http://localhost:' + num(env.PORT, 3000)).replace(/\/$/, ''),
  dataDir: env.DATA_DIR || require('path').join(__dirname, '..', 'data'),
  adminPassword,
  sessionSecret: env.SESSION_SECRET || random(),
  demoCode: env.DEMO_CODE || 'yaquedo',
  demoMode: env.DEMO_MODE !== '0',
  tz: env.TZ_DISPLAY || 'America/Mexico_City',
  pey: {
    base: env.PEY_BASE_URL || 'https://api.pey.mx',
    key: env.PEY_API_KEY || '',
    webhookSecret,
    mock,
    maxAmount: num(env.PEY_MAX_AMOUNT, 0.01),
    minGapMs: num(env.PEY_MIN_GAP_MS, 300),
    maxQueue: num(env.PEY_MAX_QUEUE, 20),
  },
  charge: {
    ttlSec: num(env.CHARGE_TTL_SEC, 600),
    maxPerOrder: num(env.CHARGE_MAX_PER_ORDER, 3),
    dailyCap: num(env.DAILY_CHARGE_CAP, 50),
    phoneDaily: num(env.PHONE_DAILY_LIMIT, 3),
    clientDaily: num(env.CLIENT_DAILY_LIMIT, 5),
    expiryMarginMs: num(env.CHARGE_EXPIRY_MARGIN_MS, 60000),
  },
  meta: {
    pageToken: env.META_PAGE_TOKEN || '',
    verifyToken: env.META_VERIFY_TOKEN || random(),
    appSecret: env.META_APP_SECRET || '',
    appId: env.META_APP_ID || '',
    pageId: env.META_PAGE_ID || '',
    graph: env.META_GRAPH_URL || 'https://graph.facebook.com',
  },
  demoAutoLive: env.DEMO_AUTO_LIVE !== '0',
};
