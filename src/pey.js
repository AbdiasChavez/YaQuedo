const crypto = require('crypto');
const { pey } = require('./config');

async function createPush({ amount, phone, concept, numRef, expiration, metadata }) {
  if (pey.mock) {
    return { ok: true, transactionId: 'mock_' + crypto.randomBytes(8).toString('hex'), codiId: String(Date.now()).padStart(20, '0') };
  }
  let res;
  try {
    res = await fetch(pey.base + '/codi/pn', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + pey.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, phoneNumber: phone, concept, expiration, numRef, metadata }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    return { ok: false, uncertain: true, error: String(e.message || e) };
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, transactionId: body.transactionId, codiId: body.codiId };
  const error = [body.error && body.error.type, body.error && body.error.message, !body.error && JSON.stringify(body).slice(0, 300)].filter(Boolean).join(': ') || 'HTTP ' + res.status;
  if (res.status >= 500) return { ok: false, uncertain: true, error };
  return { ok: false, error, status: res.status };
}

function keys(secret) {
  const raw = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  return [Buffer.from(raw, 'base64'), Buffer.from(secret, 'utf8')];
}

function sign(id, ts, body, secret = pey.webhookSecret) {
  return 'v1,' + crypto.createHmac('sha256', keys(secret)[0]).update(`${id}.${ts}.${body}`).digest('base64');
}

function verify(raw, headers, secret = pey.webhookSecret, toleranceSec = 300) {
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  const sig = headers['webhook-signature'];
  if (!id || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > toleranceSec) return false;
  const content = `${id}.${ts}.${raw}`;
  const given = sig.split(' ').map((p) => p.split(',')).filter(([v]) => v === 'v1').map(([, s]) => Buffer.from(s || '', 'base64'));
  return keys(secret).some((k) => {
    const expected = crypto.createHmac('sha256', k).update(content).digest();
    return given.some((g) => g.length === expected.length && crypto.timingSafeEqual(g, expected));
  });
}

module.exports = { createPush, sign, verify };
