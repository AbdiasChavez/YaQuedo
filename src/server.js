const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cfg = require('./config');
const { db, now, setting, setSetting, audit } = require('./db');
const { bus, sse } = require('./bus');
const crowd = require('./crowd');
const lives = require('./lives');
const clients = require('./clients');
const orders = require('./orders');
const charges = require('./charges');
const bot = require('./bot');
const pey = require('./pey');
const messenger = require('./channels/messenger');
const { simPush } = require('./channels');
const seed = require('./seed');
const sec = require('./security');

seed.run();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(sec.headers);
app.use(express.json({ limit: '64kb', strict: true, verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use('/api', sec.limit('api', 300, 60000));

const fail = (res, status, error) => res.status(status).json({ error });
const wrap = (fn, generic = false) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((e) => {
  if (generic) {
    console.error('error', req.path, e.message);
    return fail(res, 400, 'No se pudo completar la solicitud');
  }
  fail(res, 400, e.message);
});

const hash = (v) => crypto.createHash('sha256').update(String(v)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const sig = (v) => crypto.createHmac('sha256', cfg.sessionSecret).update('panel:' + v).digest('hex');
function panelRole(req) {
  if (!cfg.adminPassword) return null;
  const [exp, role, s] = (cookies(req).yq || '').split('.');
  if (!exp || !s || !/^\d+$/.test(exp) || Number(exp) < now() || !['admin', 'jurado'].includes(role)) return null;
  return safeEqual(sig(exp + '.' + role), s) ? role : null;
}
const isAdmin = (req) => !!panelRole(req);
const admin = (req, res, next) => ((req.role = panelRole(req)) ? next() : fail(res, 401, 'auth'));
const owner = (req, res, next) => (panelRole(req) === 'admin' ? next() : fail(res, 403, 'Solo el dueño de la tienda puede ver esto'));

const demoOk = (req) => !!cfg.demoCode && safeEqual(String(req.get('x-demo-code') || req.query.code || '').trim().toLowerCase(), cfg.demoCode.toLowerCase());
const tokenOf = (req) => String(req.get('x-sim-token') || req.query.token || '');
const sim = (req, res, next) => {
  const token = tokenOf(req);
  const c = /^[a-f0-9]{32}$/.test(token) ? clients.byExt('sim', token) : null;
  if (!c) return fail(res, 401, 'token');
  req.client = c;
  if (c.sim_mode === 'jurado') crowd.touch();
  next();
};
const simAction = sec.limit('sim', 40, 60000, (req) => tokenOf(req) || req.ip);

app.get('/api/public/info', (_req, res) => res.json({ mock: cfg.pey.mock, messenger: messenger.enabled() }));
app.get('/api/public/live', sec.limit('public-live', 120, 60000), (_req, res) => {
  const st = liveState();
  const live = lives.active() || lives.current();
  const rules = live ? { quick_hold_min: live.quick_hold_min, threshold_type: live.threshold_type, threshold_value: live.threshold_value, max_unpaid: live.max_unpaid, score_priority: live.score_priority, score_min_level: live.score_min_level, pay_window_min: live.pay_window_min } : null;
  res.json({ live: st.live, items: st.items.map(({ code, name, price, available }) => ({ code, name, price, available })), rules });
});

app.post('/api/sim/join', sec.limit('join', 8, 60 * 60000), wrap((req, res) => {
  if (req.body.mode !== 'jurado') return fail(res, 400, 'El modo general funciona solo en tu navegador');
  const jurado = true;
  if (!cfg.demoCode) return fail(res, 503, 'El modo jurado no está disponible');
  if (!demoOk(req)) return fail(res, 401, 'code');
  if (req.body.consent !== true) return fail(res, 400, 'Debes aceptar el aviso de privacidad');
  if (req.body.phoneOwn !== true) return fail(res, 400, 'Debes confirmar que el celular es tuyo');
  const name = sec.str(req.body.name, 40) || 'Cliente';
  const token = crypto.randomBytes(16).toString('hex');
  const c = clients.upsert('sim', token, name);
  db.prepare('UPDATE clients SET sim_mode=? WHERE id=?').run(jurado ? 'jurado' : 'general', c.id);
  if (req.body.persona === 'frecuente') seed.seedHistory(c.id, 3);
  simPush(c.id, 'bot', { text: `¡Hola ${name.split(' ')[0]}! Soy el asistente de la tienda. Para pedir, comenta en la publicación o el live: QUIERO #código, o QUIERO 2 #código para dos piezas.` });
  res.json({ token });
}, true));

function liveState(clientId) {
  const live = lives.active() || lives.current() || db.prepare("SELECT * FROM lives WHERE archived=0 ORDER BY id DESC LIMIT 1").get();
  if (!live) return { live: null, items: [] };
  const mine = {};
  const waiting = {};
  if (clientId) {
    for (const r of db.prepare(`SELECT oi.live_item_id id, SUM(oi.qty) n FROM order_items oi JOIN orders o ON o.id=oi.order_id
      WHERE o.client_id=? AND o.live_id=? AND o.status='open' AND oi.status='held' GROUP BY oi.live_item_id`).all(clientId, live.id)) mine[r.id] = r.n;
    for (const r of db.prepare(`SELECT w.live_item_id id, SUM(w.qty) n FROM waitlist w JOIN live_items li ON li.id=w.live_item_id
      WHERE w.client_id=? AND li.live_id=? AND w.status='waiting' GROUP BY w.live_item_id`).all(clientId, live.id)) waiting[r.id] = r.n;
  }
  return {
    live: { title: live.title, status: live.status, pinned: lives.pinnedText(live), closedAt: live.closed_at ? require('./format').hour(live.closed_at) : null },
    items: lives.items(live.id).filter((i) => i.active).map((i) => ({ code: i.code, name: i.name, price: i.price, available: i.available, mine: mine[i.id] || 0, waiting: waiting[i.id] || 0 })),
  };
}

app.get('/api/sim/state', sim, (req, res) => {
  const sc = clients.score(req.client);
  res.json({ ...liveState(req.client.id), me: { name: req.client.name, level: sc.level, status: req.client.status, mode: req.client.sim_mode === 'jurado' ? 'jurado' : 'general' }, mock: clients.simulated(req.client), peyMock: cfg.pey.mock });
});
app.get('/api/sim/messages', sim, (req, res) => {
  res.json(db.prepare('SELECT * FROM sim_messages WHERE client_id=? ORDER BY id DESC LIMIT 200').all(req.client.id).reverse()
    .map((m) => ({ id: m.id, dir: m.dir, at: m.created_at, ...JSON.parse(m.body) })));
});
app.post('/api/sim/comment', sim, simAction, wrap(async (req, res) => {
  const text = sec.str(req.body.text, 300);
  if (!text) return res.json({ ok: true });
  bus.emit('comments', { name: req.client.name, text, at: now() });
  const reply = await bot.handleComment(req.client, text);
  if (reply) simPush(req.client.id, 'bot', { ...reply, fromComment: text });
  res.json({ ok: true });
}, true));
app.post('/api/sim/message', sim, simAction, wrap(async (req, res) => {
  const text = sec.str(req.body.text, 500);
  if (!text) return res.json({ ok: true });
  simPush(req.client.id, 'user', { text });
  const reply = await bot.handleMessage(clients.get(req.client.id), text);
  if (reply) simPush(req.client.id, 'bot', reply);
  res.json({ ok: true });
}, true));
const POSTBACKS = new Set(['PAGAR', 'RESUMEN', 'START', 'ADDR_OK', 'ADDR_CHANGE', 'PHONE_OK', 'PHONE_CHANGE']);
app.post('/api/sim/postback', sim, simAction, wrap(async (req, res) => {
  const payload = String(req.body.payload || '');
  if (!POSTBACKS.has(payload)) return fail(res, 400, 'Acción no válida');
  simPush(req.client.id, 'user', { text: sec.str(req.body.title, 40) || payload });
  const reply = await bot.handlePostback(clients.get(req.client.id), payload);
  if (reply) simPush(req.client.id, 'bot', reply);
  res.json({ ok: true });
}, true));
app.post('/api/sim/bank-accept', sim, simAction, wrap(async (req, res) => {
  if (!clients.simulated(req.client)) return fail(res, 404, 'No disponible');
  const ch = db.prepare('SELECT c.* FROM charges c JOIN orders o ON o.id=c.order_id WHERE c.id=? AND o.client_id=?').get(Number(req.body.chargeId), req.client.id);
  if (!ch || !(ch.simulated || cfg.pey.mock) || !String(ch.pey_tx || '').startsWith('mock_')) return fail(res, 404, 'Cobro no encontrado');
  if (!['pending', 'uncertain'].includes(ch.status)) return fail(res, 400, 'El cobro ya no está vigente');
  const r = simulateSettle(ch);
  res.status(r.status).json({ ok: r.status === 200 });
}, true));
function simulateSettle(ch) {
  const body = JSON.stringify({
    amount: ch.amount, apiKeyId: 'mock', concept: `Ya Quedo pedido ${ch.order_id}`, datePaid: Math.floor(now() / 1000),
    metadata: { clabe: '000000000000000000', bankCode: 40012, accountType: 40, description: `Ya Quedo pedido ${ch.order_id}`,
      trackingKey: 'SIM' + String(now()).slice(-7), externalMetadata: { chargeId: String(ch.id), orderId: String(ch.order_id) } },
    numRef: ch.num_ref, transactionId: ch.pey_tx, type: 'codi.pn.payment_received',
  });
  const id = 'msg_' + crypto.randomBytes(8).toString('hex');
  const ts = String(Math.floor(now() / 1000));
  return handlePeyWebhook(body, { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': pey.sign(id, ts, body) });
}
crowd.init({
  settle: (chargeId) => {
    const ch = db.prepare('SELECT * FROM charges WHERE id=?').get(chargeId);
    if (ch && ch.simulated && String(ch.pey_tx || '').startsWith('mock_') && ['pending', 'uncertain'].includes(ch.status)) simulateSettle(ch);
  },
});
app.get('/api/sim/stream', sec.streamLimit(6), sim, (req, res) => sse(req, res, ['sim:' + req.client.id, 'live', 'comments']));

function handlePeyWebhook(raw, headers) {
  if (!pey.verify(raw, headers)) return { status: 401 };
  const fresh = db.prepare('INSERT OR IGNORE INTO webhook_events(id,received_at) VALUES(?,?)').run(headers['webhook-id'], now()).changes;
  if (!fresh) return { status: 200 };
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return { status: 400 };
  }
  const type = (body && body.type) || '?';
  if (/^codi\.(pn|qr)\.payment_received$/.test(type)) {
    const r = charges.onPaid(body);
    console.log(`webhook pey ${type}: ${r.ok ? 'pago confirmado' : r.duplicate ? 'ya estaba pagado' : r.mismatch ? 'datos no coinciden' : 'cobro desconocido'}`);
  } else console.log(`webhook pey ${type}: ignorado`);
  return { status: 200 };
}

const badSignatures = sec.limit('webhook-bad', 20, 60000);
app.post('/webhooks/pey', sec.limit('webhook', 120, 60000), (req, res) => {
  const h = { 'webhook-id': req.get('webhook-id'), 'webhook-timestamp': req.get('webhook-timestamp'), 'webhook-signature': req.get('webhook-signature') };
  try {
    const r = handlePeyWebhook(req.rawBody || '', h);
    if (r.status === 401) {
      console.warn('webhook de pey con firma inválida desde', req.ip);
      return badSignatures(req, res, () => res.status(401).json({ ok: false }));
    }
    res.status(r.status).json({ ok: r.status === 200 });
  } catch (e) {
    console.error('webhook pey', e.message);
    res.status(500).json({ ok: false });
  }
});
app.get('/webhooks/meta', sec.limit('meta', 60, 60000), messenger.verify);
app.post('/webhooks/meta', sec.limit('meta', 600, 60000), messenger.webhook);

app.post('/api/panel/login', sec.sameOrigin, sec.limit('login', 20, 15 * 60000), (req, res) => {
  if (!cfg.adminPassword) return fail(res, 503, 'Panel deshabilitado: falta configurar ADMIN_PASSWORD en el servidor');
  const wait = sec.loginGuard(req.ip);
  if (wait) {
    res.setHeader('Retry-After', String(wait));
    return fail(res, 429, `Demasiados intentos. Espera ${Math.ceil(wait / 60)} min.`);
  }
  const given = String(req.body.password || '');
  const isJury = !!cfg.demoCode && safeEqual(given.trim().toLowerCase(), cfg.demoCode.toLowerCase());
  if (!safeEqual(given, cfg.adminPassword) && !isJury) {
    sec.loginFailed(req.ip);
    audit('login_fallido', { detail: 'Intento fallido de acceso al panel' });
    return fail(res, 401, 'Contraseña incorrecta');
  }
  sec.loginOk(req.ip);
  if (isJury) audit('login_jurado', { detail: 'Acceso al panel con la clave del jurado' });
  const exp = String(now() + 12 * 3600000);
  const role = safeEqual(given, cfg.adminPassword) ? 'admin' : 'jurado';
  res.setHeader('Set-Cookie', `yq=${exp}.${role}.${sig(exp + '.' + role)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/panel/logout', sec.sameOrigin, (_req, res) => {
  res.setHeader('Set-Cookie', 'yq=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
  res.json({ ok: true });
});

const startOfDay = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const isSim = (channel) => cfg.demoMode && channel === 'sim';
function maskOrder(o, channel) {
  if (!isSim(channel)) return o;
  return { ...o, cphone: sec.maskPhone(o.cphone), phone: sec.maskPhone(o.phone), address: sec.maskAddress(o.address), charge: o.charge && { ...o.charge, phone: sec.maskPhone(o.charge.phone) } };
}
const channelOf = (clientId) => (clients.get(clientId) || {}).channel;


const CONTACT = { minMs: 4000, maxMs: 2 * 3600000, perIpDay: 5, globalDay: 150, maxStored: 1500 };
const ipHash = (req) => crypto.createHmac('sha256', cfg.sessionSecret).update('ip:' + req.ip).digest('hex').slice(0, 32);
const contactSig = (t) => crypto.createHmac('sha256', cfg.sessionSecret).update('contact:' + t).digest('hex').slice(0, 32);
app.get('/api/contact/token', sec.limit('contact-token', 30, 60 * 60000), (_req, res) => {
  const t = String(now());
  res.json({ token: `${t}.${contactSig(t)}` });
});
app.post('/api/contact', sec.sameOrigin, sec.limit('contact', 5, 60 * 60000), (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true });
  const [t, s] = String(b.token || '').split('.');
  const age = now() - Number(t);
  if (!t || !s || !/^\d+$/.test(t) || !safeEqual(contactSig(t), s) || age > CONTACT.maxMs) return fail(res, 400, 'El formulario expiró. Recarga la página e inténtalo de nuevo.');
  if (age < CONTACT.minMs) return fail(res, 400, 'Tómate unos segundos para escribir tu mensaje.');
  const name = sec.str(b.name, 60);
  const email = sec.str(b.email, 120).toLowerCase();
  const message = String(b.message ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500);
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return fail(res, 400, 'Revisa tu correo electrónico.');
  if (message.length < 10) return fail(res, 400, 'Escribe un mensaje de al menos 10 caracteres.');
  if ((message.match(/https?:\/\//gi) || []).length > 2) return fail(res, 400, 'Tu mensaje tiene demasiados enlaces.');
  const ih = ipHash(req);
  const day = now() - 86400000;
  if (db.prepare('SELECT COUNT(*) n FROM contact_messages WHERE ip_hash=? AND created_at>?').get(ih, day).n >= CONTACT.perIpDay) return fail(res, 429, 'Ya recibimos varios mensajes tuyos hoy. Escríbenos por correo si es urgente.');
  if (db.prepare('SELECT 1 FROM contact_messages WHERE ip_hash=? AND message=? AND created_at>?').get(ih, message, day)) return res.json({ ok: true });
  if (db.prepare('SELECT COUNT(*) n FROM contact_messages WHERE created_at>?').get(day).n >= CONTACT.globalDay || db.prepare('SELECT COUNT(*) n FROM contact_messages').get().n >= CONTACT.maxStored) {
    return fail(res, 503, 'El buzón está lleno por hoy. Escríbenos por correo.');
  }
  db.prepare('INSERT INTO contact_messages(name,email,message,ip_hash,created_at) VALUES(?,?,?,?,?)').run(name || null, email || null, message, ih, now());
  bus.emit('panel', { type: 'messages' });
  res.json({ ok: true });
});

const p = express.Router();
p.use(sec.sameOrigin, admin);
p.get('/overview', (req, res) => {
  const live = lives.current();
  const chargesToday = db.prepare("SELECT COUNT(*) n FROM charges WHERE created_at>=? AND status!='failed' AND simulated=0").get(startOfDay()).n;
  const warnings = [...cfg.warnings];
  if (chargesToday >= cfg.charge.dailyCap * 0.8) warnings.push(`La demo lleva ${chargesToday} de ${cfg.charge.dailyCap} cobros de hoy.`);
  if (db.prepare("SELECT COUNT(*) n FROM audit WHERE type='pago_inconsistente' AND created_at>=?").get(startOfDay()).n) warnings.push('Hoy llegó al menos un aviso de pago inconsistente. Revisa el historial.');
  res.json({
    live: live ? { ...live, items: lives.items(live.id), pinned: lives.pinnedText(live) } : null,
    products: lives.products.list(),
    settings: { charges_enabled: setting('charges_enabled', true) },
    mode: { mock: cfg.pey.mock, messenger: messenger.enabled(), maxAmount: cfg.pey.maxAmount, demo: cfg.demoMode },
    counters: { chargesToday, dailyCap: cfg.charge.dailyCap },
    warnings,
    role: req.role,
    unread: req.role === 'admin' ? db.prepare('SELECT COUNT(*) n FROM contact_messages WHERE read=0').get().n : 0,
  });
});

function productInput(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) {
    out.name = sec.str(b.name, 80);
    if (!out.name) throw new Error('El nombre es obligatorio');
  }
  if (!partial || b.price !== undefined) out.price = sec.money(b.price);
  if (!partial || b.stock !== undefined) out.stock = sec.int(b.stock ?? 0, 0, 100000);
  return out;
}
const idParam = (req) => sec.int(req.params.id, 1, Number.MAX_SAFE_INTEGER);

p.post('/products', wrap((req, res) => res.json(lives.products.create(productInput(req.body, false)))));
p.patch('/products/:id', wrap((req, res) => {
  lives.products.update(idParam(req), productInput(req.body, true));
  res.json({ ok: true });
}));
p.delete('/products/:id', wrap((req, res) => {
  lives.products.archive(idParam(req));
  res.json({ ok: true });
}));
p.post('/lives', wrap((req, res) => {
  const l = lives.create({ ...req.body, title: sec.str(req.body.title, 80) || 'Venta' });
  if (req.body.linkAll === true) for (const pr of lives.products.list()) lives.linkProduct(l.id, pr.id, pr.stock);
  lives.emit();
  res.json({ ok: true });
}));
p.patch('/lives/:id', wrap((req, res) => {
  const body = { ...req.body };
  if (body.title !== undefined) body.title = sec.str(body.title, 80) || 'Venta';
  lives.configure(idParam(req), body);
  res.json({ ok: true });
}));
p.post('/lives/:id/start', wrap((req, res) => {
  lives.start(idParam(req));
  res.json({ ok: true });
}));
p.post('/lives/:id/close', wrap((req, res) => {
  orders.close(idParam(req));
  res.json({ ok: true });
}));
p.post('/lives/:id/archive', wrap((req, res) => {
  db.prepare("UPDATE lives SET archived=1 WHERE id=? AND status='closed'").run(idParam(req));
  lives.emit();
  res.json({ ok: true });
}));
p.post('/lives/:id/items', wrap((req, res) => {
  const stock = req.body.stock === undefined || req.body.stock === '' ? undefined : sec.int(req.body.stock, 0, 100000);
  const code = lives.linkProduct(idParam(req), sec.int(req.body.productId, 1, Number.MAX_SAFE_INTEGER), stock);
  lives.emit();
  res.json({ code });
}));
p.patch('/items/:id', wrap((req, res) => {
  const body = {};
  if (req.body.stock !== undefined) body.stock = sec.int(req.body.stock, 0, 100000);
  if (req.body.active !== undefined) body.active = !!req.body.active;
  if (req.body.price !== undefined) body.price = sec.money(req.body.price);
  const it = lives.updateItem(idParam(req), body);
  if (body.stock !== undefined) rebalance(it);
  res.json({ ok: true });
}));
p.get('/orders', (_req, res) => res.json({
  pending: orders.listPending().map((o) => maskOrder(o, channelOf(o.client_id))),
  paid: orders.listPaid().map((o) => maskOrder(o, channelOf(o.client_id))),
}));
p.post('/orders/:id/cancel', wrap((req, res) => res.json(orders.cancel(idParam(req)))));
p.post('/order-items/:id/cancel', wrap((req, res) => {
  const r = orders.cancelLine(idParam(req));
  res.json(r.error ? { error: r.error } : { ok: true });
}));
p.get('/clients', (_req, res) => res.json(clients.list().map((c) => ({
  id: c.id, name: c.name, channel: c.channel, mode: c.channel === 'sim' ? (c.sim_mode === 'jurado' || c.sim_mode === 'bot' ? c.sim_mode : 'general') : null, status: c.status, vip: c.vip, score: c.score,
  phone: isSim(c.channel) ? sec.maskPhone(c.phone) : c.phone,
}))));
const ACTIONS = new Set(['block', 'unblock', 'unsuspect', 'vip', 'unvip']);
p.post('/clients/:id/:action', wrap((req, res) => {
  const id = idParam(req);
  const a = req.params.action;
  if (!ACTIONS.has(a) || !clients.get(id)) throw new Error('Acción no válida');
  if (a === 'block') orders.block(id);
  else if (a === 'unblock' || a === 'unsuspect') clients.setStatus(id, 'normal');
  else {
    clients.setVip(id, a === 'vip');
    for (const o of db.prepare("SELECT id FROM orders WHERE client_id=? AND status='open'").all(id)) orders.retier(o.id);
  }
  bus.emit('panel', { type: 'clients' });
  res.json({ ok: true });
}));
p.delete('/clients/:id', wrap((req, res) => {
  const r = orders.forget(idParam(req));
  if (r.error) return fail(res, 409, r.error);
  bus.emit('panel', { type: 'clients' });
  res.json({ ok: true });
}));
p.get('/messages', owner, (_req, res) => res.json(db.prepare('SELECT id, name, email, message, created_at, read FROM contact_messages ORDER BY id DESC LIMIT 300').all()));
p.post('/messages/:id/read', owner, (req, res) => {
  db.prepare('UPDATE contact_messages SET read=1 WHERE id=?').run(idParam(req));
  res.json({ ok: true });
});
p.delete('/messages/:id', owner, (req, res) => {
  db.prepare('DELETE FROM contact_messages WHERE id=?').run(idParam(req));
  res.json({ ok: true });
});
p.get('/audit', (_req, res) => res.json(db.prepare(`SELECT a.id, a.type, a.detail, a.created_at, c.name cname FROM audit a
  LEFT JOIN clients c ON c.id=a.client_id ORDER BY a.id DESC LIMIT 300`).all()));
p.post('/settings', wrap((req, res) => {
  if (req.body.charges_enabled !== undefined) {
    setSetting('charges_enabled', req.body.charges_enabled === true);
    audit(req.body.charges_enabled === true ? 'cobros_reactivados' : 'cobros_pausados', { detail: 'Interruptor de emergencia' });
  }
  bus.emit('panel', { type: 'settings' });
  res.json({ ok: true });
}));
p.get('/stream', sec.streamLimit(6), (req, res) => sse(req, res, ['panel', 'live']));
app.use('/api/panel', p);

function rebalance(it) {
  const fresh = lives.item(it.id);
  let over = fresh.held + fresh.sold - fresh.stock;
  if (over <= 0) return orders.processWaitlist(it.id);
  const held = db.prepare(`SELECT oi.*, o.client_id FROM order_items oi JOIN orders o ON o.id=oi.order_id
    WHERE oi.live_item_id=? AND oi.status='held' ORDER BY oi.created_at DESC`).all(it.id);
  for (const l of held) {
    if (over <= 0) break;
    if (orders.activeCharge(l.order_id)) continue;
    const take = Math.min(over, l.qty);
    db.prepare('UPDATE live_items SET held=held-? WHERE id=?').run(take, it.id);
    if (take === l.qty) db.prepare("UPDATE order_items SET status='released' WHERE id=?").run(l.id);
    else db.prepare('UPDATE order_items SET qty=qty-? WHERE id=?').run(take, l.id);
    db.prepare('INSERT INTO waitlist(live_item_id,client_id,qty,created_at) VALUES(?,?,?,?)').run(it.id, l.client_id, take, now() - 86400000);
    require('./channels').send(l.client_id, { text: `La tienda ajustó el inventario del #${fresh.code} (${fresh.name}). Te pasamos a la lista de espera por ${take} pieza(s); si se libera, te aviso.` });
    over -= take;
  }
  bus.emit('panel', { type: 'orders' });
}

app.use('/api', (_req, res) => fail(res, 404, 'No encontrado'));
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'], dotfiles: 'deny', index: 'index.html' }));
app.use((_req, res) => res.status(404).sendFile(path.join(__dirname, '..', 'public', 'index.html')));
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('error', req.path, err.message);
  res.status(status).json({ error: status === 413 ? 'Solicitud demasiado grande' : status < 500 ? 'Solicitud inválida' : 'Error del servidor' });
});

setInterval(() => {
  try {
    charges.sweep();
    orders.sweep();
  } catch (e) {
    console.error('sweep', e.message);
  }
}, 3000);

if (require.main === module) {
  app.listen(cfg.port, () => {
    console.log(`Ya Quedó escuchando en :${cfg.port} · pey ${cfg.pey.mock ? 'SIMULADO' : 'REAL'} · Messenger ${messenger.enabled() ? 'activo' : 'apagado'}`);
    for (const w of cfg.warnings) console.warn('AVISO:', w);
    messenger.setupProfile();
    messenger.startLivePoller();
  });
}

module.exports = { app, handlePeyWebhook };
