const env = process.env;
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

module.exports = {
  port: num(env.PORT, 3000),
  baseUrl: env.BASE_URL || '',
  dataDir: env.DATA_DIR || require('path').join(__dirname, '..', 'data'),
  adminPassword: env.ADMIN_PASSWORD || 'demo',
  sessionSecret: env.SESSION_SECRET || 'dev-session-secret',
  demoCode: env.DEMO_CODE || 'yaquedo',
  tz: env.TZ_DISPLAY || 'America/Mexico_City',
  pey: {
    base: env.PEY_BASE_URL || 'https://api.pey.mx',
    key: env.PEY_API_KEY || '',
    webhookSecret: env.PEY_WEBHOOK_SECRET || 'whsec_ZGV2LXNlY3JldC1kZXYtc2VjcmV0LWRldg==',
    mock: !env.PEY_API_KEY || env.PEY_MODE === 'mock',
    maxAmount: num(env.PEY_MAX_AMOUNT, 0.01),
  },
  charge: {
    ttlSec: num(env.CHARGE_TTL_SEC, 600),
    maxPerOrder: num(env.CHARGE_MAX_PER_ORDER, 3),
    dailyCap: num(env.DAILY_CHARGE_CAP, 50),
    phoneDaily: num(env.PHONE_DAILY_LIMIT, 3),
    expiryMarginMs: num(env.CHARGE_EXPIRY_MARGIN_MS, 60000),
  },
  meta: {
    pageToken: env.META_PAGE_TOKEN || '',
    verifyToken: env.META_VERIFY_TOKEN || 'yaquedo-verify',
    appSecret: env.META_APP_SECRET || '',
    appId: env.META_APP_ID || '',
    pageId: env.META_PAGE_ID || '',
    graph: env.META_GRAPH_URL || 'https://graph.facebook.com',
  },
  demoAutoLive: env.DEMO_AUTO_LIVE !== '0',
};
