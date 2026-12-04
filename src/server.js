const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cfg = require('./config');
const { db, now, setting, setSetting } = require('./db');
const { bus, sse } = require('./bus');
const lives = require('./lives');
const clients = require('./clients');
const orders = require('./orders');
const charges = require('./charges');
const bot = require('./bot');
const pey = require('./pey');
const messenger = require('./channels/messenger');
const { simPush } = require('./channels');
const seed = require('./seed');

seed.run();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
const sig = (v) => crypto.createHmac('sha256', cfg.sessionSecret).update(v).digest('hex');
function isAdmin(req) {
  const t = cookies(req).yq || '';
  const [exp, s] = t.split('.');
  return exp && s && Number(exp) > now() && crypto.timingSafeEqual(Buffer.from(sig(exp)), Buffer.from(s.padEnd(64).slice(0, 64)));
}
const admin = (req, res, next) => (isAdmin(req) ? next() : res.status(401).json({ error: 'auth' }));

const demoOk = (req) => (req.get('x-demo-code') || req.query.code || '').trim().toLowerCase() === cfg.demoCode.toLowerCase();
function simClient(req) {
  const token = req.get('x-sim-token') || req.query.token;
  return token ? clients.byExt('sim', token) : null;
}
const sim = (req, res, next) => {
  if (!demoOk(req)) return res.status(401).json({ error: 'code' });
  const c = simClient(req);
  if (!c) return res.status(401).json({ error: 'token' });
  req.client = c;
  next();
};

app.get('/api/public/info', (_req, res) => res.json({ mock: cfg.pey.mock, messenger: messenger.enabled() }));

app.post('/api/sim/join', wrap((req, res) => {
  if (!demoOk(req)) return res.status(401).json({ error: 'code' });
  const name = String(req.body.name || '').trim().slice(0, 40) || 'Cliente';
  const token = crypto.randomBytes(16).toString('hex');
  const c = clients.upsert('sim', token, name);
  if (req.body.persona === 'frecuente') seed.seedHistory(c.id, 3);
  simPush(c.id, 'bot', { text: `¡Hola ${name.split(' ')[0]}! Soy el asistente de la tienda. Para pedir, comenta en el live: QUIERO #código` });
  res.json({ token, clientId: c.id });
}));

function liveState() {
  const live = lives.active() || lives.current();
  if (!live) return { live: null, items: [] };
  return {
    live: { id: live.id, title: live.title, status: live.status, pinned: lives.pinnedText(live) },
    items: lives.items(live.id).filter((i) => i.active).map((i) => ({ code: i.code, name: i.name, price: i.price, available: i.available, stock: i.stock })),
  };
}

app.get('/api/sim/state', sim, (req, res) => {
  const sc = clients.score(req.client);
  res.json({ ...liveState(), me: { name: req.client.name, level: sc.level, status: req.client.status }, mock: cfg.pey.mock });
});
app.get('/api/sim/messages', sim, (req, res) => {
  res.json(db.prepare('SELECT * FROM sim_messages WHERE client_id=? ORDER BY id DESC LIMIT 200').all(req.client.id).reverse()
    .map((m) => ({ id: m.id, dir: m.dir, at: m.created_at, ...JSON.parse(m.body) })));
});
app.post('/api/sim/comment', sim, wrap(async (req, res) => {
  const text = String(req.body.text || '').slice(0, 300);
  if (!text.trim()) return res.json({ ok: true });
  bus.emit('comments', { name: req.client.name, text, at: now() });
  const reply = await bot.handleComment(req.client, text);
  if (reply) simPush(req.client.id, 'bot', { ...reply, fromComment: text });
  res.json({ ok: true });
}));
app.post('/api/sim/message', sim, wrap(async (req, res) => {
  const text = String(req.body.text || '').slice(0, 500);
  if (!text.trim()) return res.json({ ok: true });
  simPush(req.client.id, 'user', { text });
  const reply = await bot.handleMessage(clients.get(req.client.id), text);
  if (reply) simPush(req.client.id, 'bot', reply);
  res.json({ ok: true });
}));
app.post('/api/sim/postback', sim, wrap(async (req, res) => {
  const payload = String(req.body.payload || '');
  simPush(req.client.id, 'user', { text: String(req.body.title || payload).slice(0, 40) });
  const reply = await bot.handlePostback(clients.get(req.client.id), payload);
  if (reply) simPush(req.client.id, 'bot', reply);
  res.json({ ok: true });
}));
app.post('/api/sim/bank-accept', sim, wrap(async (req, res) => {
  if (!cfg.pey.mock) return res.status(400).json({ error: 'Solo en modo simulado' });
  const ch = db.prepare('SELECT c.* FROM charges c JOIN orders o ON o.id=c.order_id WHERE c.id=? AND o.client_id=?').get(Number(req.body.chargeId), req.client.id);
  if (!ch) return res.status(404).json({ error: 'Cobro no encontrado' });
  if (!['pending', 'uncertain'].includes(ch.status)) return res.status(400).json({ error: 'El cobro ya no está vigente' });
  const body = JSON.stringify({
    amount: ch.amount, apiKeyId: 'mock', concept: `Ya Quedo pedido ${ch.order_id}`, datePaid: Math.floor(now() / 1000),
    metadata: { clabe: '000000000000000000', bankCode: 40012, accountType: 40, description: `Ya Quedo pedido ${ch.order_id}`,
      trackingKey: 'SIM' + String(now()).slice(-7), externalMetadata: { chargeId: String(ch.id), orderId: String(ch.order_id) } },
    numRef: ch.num_ref, transactionId: ch.pey_tx, type: 'codi.pn.payment_received',
  });
  const id = 'msg_' + crypto.randomBytes(8).toString('hex');
  const ts = String(Math.floor(now() / 1000));
  const r = handlePeyWebhook(body, { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': pey.sign(id, ts, body) });
  res.status(r.status).json(r);
}));
app.get('/api/sim/stream', sim, (req, res) => sse(req, res, ['sim:' + req.client.id, 'live', 'comments']));

function handlePeyWebhook(raw, headers) {
  if (!pey.verify(raw, headers)) return { status: 401, error: 'firma' };
  const id = headers['webhook-id'];
  const fresh = db.prepare('INSERT OR IGNORE INTO webhook_events(id,received_at) VALUES(?,?)').run(id, now()).changes;
  if (!fresh) return { status: 200, duplicate: true };
  const body = JSON.parse(raw);
  if (/payment_received$/.test(body.type || '')) return { status: 200, ...charges.onPaid(body) };
  return { status: 200, ignored: true };
}

app.post('/webhooks/pey', (req, res) => {
  const h = { 'webhook-id': req.get('webhook-id'), 'webhook-timestamp': req.get('webhook-timestamp'), 'webhook-signature': req.get('webhook-signature') };
  try {
    const r = handlePeyWebhook(req.rawBody || '', h);
    res.status(r.status).json(r);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
app.get('/webhooks/meta', messenger.verify);
app.post('/webhooks/meta', messenger.webhook);

app.post('/api/panel/login', (req, res) => {
  const a = Buffer.from(String(req.body.password || ''));
  const b = Buffer.from(cfg.adminPassword);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Contraseña incorrecta' });
  const exp = String(now() + 7 * 86400000);
  res.setHeader('Set-Cookie', `yq=${exp}.${sig(exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/panel/logout', (_req, res) => {
  res.setHeader('Set-Cookie', 'yq=; Path=/; Max-Age=0');
  res.json({ ok: true });
});

const p = express.Router();
p.use(admin);
p.get('/overview', (_req, res) => {
  const live = lives.current();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  res.json({
    live: live ? { ...live, items: lives.items(live.id), pinned: lives.pinnedText(live) } : null,
    products: lives.products.list(),
    settings: { charges_enabled: setting('charges_enabled', true) },
    mode: { mock: cfg.pey.mock, messenger: messenger.enabled(), maxAmount: cfg.pey.maxAmount },
    counters: { chargesToday: db.prepare("SELECT COUNT(*) n FROM charges WHERE created_at>=? AND status!='failed'").get(today.getTime()).n, dailyCap: cfg.charge.dailyCap },
  });
});
p.post('/products', wrap((req, res) => res.json(lives.products.create(req.body))));
p.patch('/products/:id', wrap((req, res) => res.json(lives.products.update(+req.params.id, req.body) || { ok: true })));
p.delete('/products/:id', wrap((req, res) => res.json(lives.products.archive(+req.params.id) && { ok: true })));
p.post('/lives', wrap((req, res) => {
  const l = lives.create(req.body);
  if (req.body.linkAll) for (const pr of lives.products.list()) lives.linkProduct(l.id, pr.id, pr.stock);
  res.json(l);
}));
p.patch('/lives/:id', wrap((req, res) => res.json(lives.configure(+req.params.id, req.body))));
p.post('/lives/:id/start', wrap((req, res) => res.json(lives.start(+req.params.id))));
p.post('/lives/:id/close', wrap((req, res) => res.json(orders.close(+req.params.id))));
p.post('/lives/:id/archive', wrap((req, res) => {
  db.prepare("UPDATE lives SET archived=1 WHERE id=? AND status='closed'").run(+req.params.id);
  lives.emit();
  res.json({ ok: true });
}));
p.post('/lives/:id/items', wrap((req, res) => {
  const code = lives.linkProduct(+req.params.id, +req.body.productId, req.body.stock === undefined || req.body.stock === '' ? undefined : +req.body.stock);
  lives.emit();
  res.json({ code });
}));
p.patch('/items/:id', wrap((req, res) => {
  const it = lives.updateItem(+req.params.id, req.body);
  if (req.body.stock !== undefined) rebalance(it);
  res.json(it);
}));
p.get('/orders', (_req, res) => res.json({ pending: orders.listPending(), paid: orders.listPaid() }));
p.post('/orders/:id/cancel', wrap((req, res) => res.json(orders.cancel(+req.params.id))));
p.post('/order-items/:id/cancel', wrap((req, res) => res.json(orders.cancelLine(+req.params.id))));
p.get('/clients', (_req, res) => res.json(clients.list().filter((c) => c.channel !== 'seed' || true)));
p.post('/clients/:id/:action', wrap((req, res) => {
  const id = +req.params.id;
  const a = req.params.action;
  if (a === 'block') orders.block(id);
  else if (a === 'unblock' || a === 'unsuspect') clients.setStatus(id, 'normal');
  else if (a === 'suspect') clients.setStatus(id, 'suspect');
  else if (a === 'vip' || a === 'unvip') {
    clients.setVip(id, a === 'vip');
    for (const o of db.prepare("SELECT id FROM orders WHERE client_id=? AND status='open'").all(id)) orders.retier(o.id);
  } else throw new Error('Acción no válida');
  bus.emit('panel', { type: 'clients' });
  res.json({ ok: true });
}));
p.get('/audit', (_req, res) => res.json(db.prepare(`SELECT a.*, c.name cname FROM audit a LEFT JOIN clients c ON c.id=a.client_id ORDER BY a.id DESC LIMIT 300`).all()));
p.post('/settings', wrap((req, res) => {
  if (req.body.charges_enabled !== undefined) setSetting('charges_enabled', !!req.body.charges_enabled);
  bus.emit('panel', { type: 'settings' });
  res.json({ ok: true });
}));
p.get('/stream', (req, res) => sse(req, res, ['panel', 'live']));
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

app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

setInterval(() => {
  try {
    charges.sweep();
    orders.sweep();
  } catch (e) {
    console.error('sweep', e);
  }
}, 3000);

if (require.main === module) {
  app.listen(cfg.port, () => {
    console.log(`Ya Quedó escuchando en :${cfg.port} · pey ${cfg.pey.mock ? 'SIMULADO' : 'REAL'} · Messenger ${messenger.enabled() ? 'activo' : 'apagado'}`);
    messenger.setupProfile();
  });
}

module.exports = { app, handlePeyWebhook };
