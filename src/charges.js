const { db, tx, now, audit, setting } = require('./db');
const { bus } = require('./bus');
const cfg = require('./config');
const pey = require('./pey');
const clients = require('./clients');
const orders = require('./orders');

const notify = () => require('./notify');
const MIN = 60000;
const startOfDay = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const clientActiveCharge = (clientId) => db.prepare(`SELECT c.* FROM charges c JOIN orders o ON o.id=c.order_id
  WHERE o.client_id=? AND c.status IN ('creating','pending','uncertain') ORDER BY c.id DESC LIMIT 1`).get(clientId);

function payableOrder(clientId) {
  const os = db.prepare("SELECT * FROM orders WHERE client_id=? AND status='open' AND cancel_pending=0 ORDER BY id DESC").all(clientId);
  return os.find((o) => orders.lines(o.id).some((l) => l.status === 'held')) || null;
}

function startPay(clientId) {
  const c = clients.get(clientId);
  if (c.status === 'blocked') return { error: 'blocked' };
  if (c.status === 'suspect') return { error: 'suspect' };
  const active = clientActiveCharge(clientId);
  if (active) return { error: 'active', charge: active };
  const o = payableOrder(clientId);
  if (!o) return { error: 'none' };
  if (o.charges_count >= cfg.charge.maxPerOrder) return { error: 'limit' };
  if (orders.deadline(o) < now()) return { error: 'expired' };
  if (!setting('charges_enabled', true)) return { error: 'disabled' };
  const intent = now() + 10 * MIN;
  if ((o.intent_until || 0) < intent) db.prepare('UPDATE orders SET intent_until=? WHERE id=?').run(intent, o.id);
  return { ok: true, order: orders.get(o.id) };
}

const reserve = tx((orderId, phone, address) => {
  const o = orders.get(orderId);
  if (!o || o.status !== 'open') return { error: 'estado' };
  if (clients.get(o.client_id).status !== 'normal') return { error: 'suspect' };
  const active = clientActiveCharge(o.client_id);
  if (active) return { error: 'active', charge: active };
  if (o.charges_count >= cfg.charge.maxPerOrder) return { error: 'limit' };
  if (!setting('charges_enabled', true)) return { error: 'disabled' };
  const today = startOfDay();
  const sim = clients.simulated(clients.get(o.client_id));
  if (!sim) {
    if (db.prepare("SELECT COUNT(*) n FROM charges WHERE created_at>=? AND status!='failed' AND simulated=0").get(today).n >= cfg.charge.dailyCap) return { error: 'cap' };
    if (db.prepare("SELECT COUNT(*) n FROM charges WHERE phone=? AND created_at>=? AND status!='failed' AND simulated=0").get(phone, today).n >= cfg.charge.phoneDaily) return { error: 'phone_limit' };
  }
  if (db.prepare("SELECT COUNT(*) n FROM charges c JOIN orders x ON x.id=c.order_id WHERE x.client_id=? AND c.created_at>=? AND c.status!='failed'").get(o.client_id, today).n >= cfg.charge.clientDaily) return { error: 'client_limit' };
  const total = orders.total(o.id);
  if (total <= 0) return { error: 'empty' };
  const amount = Math.round((!sim && cfg.pey.maxAmount > 0 ? Math.min(total, cfg.pey.maxAmount) : total) * 100) / 100;
  const t = now();
  const ttl = cfg.charge.ttlSec * 1000;
  const r = db.prepare("INSERT INTO charges(order_id,amount,status,phone,expires_at,created_at,simulated) VALUES(?,?,'creating',?,?,?,?)").run(o.id, amount, phone, t + ttl, t, sim ? 1 : 0);
  const numRef = String(r.lastInsertRowid % 10000000);
  db.prepare('UPDATE charges SET num_ref=? WHERE id=?').run(numRef, r.lastInsertRowid);
  const left = orders.deadline({ ...o, intent_until: 0 }) - t;
  const graceNeeded = left < ttl;
  db.prepare('UPDATE orders SET charges_count=charges_count+1, phone=?, address=?, grace_until=?, updated_at=? WHERE id=?')
    .run(phone, address, graceNeeded ? t + ttl + MIN : o.grace_until, t, o.id);
  return { ok: true, chargeId: r.lastInsertRowid, amount, total, numRef, grace: graceNeeded && left < 3 * MIN, simulated: sim };
});

async function create(orderId, phone, address) {
  const r = reserve(orderId, phone, address);
  if (!r.ok) return r;
  const o = orders.get(orderId);
  const res = await pey.createPush({
    amount: r.amount,
    phone,
    concept: `Ya Quedo pedido ${o.id}`.slice(0, 40),
    numRef: r.numRef,
    expiration: cfg.charge.ttlSec,
    metadata: { chargeId: String(r.chargeId), orderId: String(o.id) },
    simulate: r.simulated,
  });
  if (res.ok) {
    db.prepare("UPDATE charges SET status='pending', pey_tx=?, codi_id=? WHERE id=?").run(res.transactionId, res.codiId, r.chargeId);
    console.log(`${r.simulated ? 'cobro simulado' : 'pey cobro'} ${r.chargeId} enviado por $${r.amount}; vence en ${Math.round(cfg.charge.ttlSec / 60)} min`);
    audit('cobro_enviado', { live_id: o.live_id, client_id: o.client_id, order_id: o.id, detail: `Cobro ${r.chargeId} por $${r.amount}` });
  } else if (res.uncertain) {
    console.error(`pey cobro ${r.chargeId} incierto:`, res.error);
    db.prepare("UPDATE charges SET status='uncertain', error=? WHERE id=?").run(res.error, r.chargeId);
    audit('cobro_incierto', { live_id: o.live_id, client_id: o.client_id, order_id: o.id, detail: res.error });
  } else {
    console.error(`pey cobro ${r.chargeId} rechazado (HTTP ${res.status}):`, res.error);
    db.prepare("UPDATE charges SET status='failed', error=? WHERE id=?").run(res.error, r.chargeId);
    db.prepare('UPDATE orders SET charges_count=MAX(0,charges_count-1) WHERE id=?').run(o.id);
    audit('cobro_fallido', { live_id: o.live_id, client_id: o.client_id, order_id: o.id, detail: res.error });
    bus.emit('panel', { type: 'orders' });
    return { error: res.status === 429 ? 'busy' : 'pey', detail: res.error };
  }
  bus.emit('panel', { type: 'orders' });
  return { ok: true, charge: db.prepare('SELECT * FROM charges WHERE id=?').get(r.chargeId), total: r.total, grace: r.grace, uncertain: !!res.uncertain, simulated: r.simulated };
}

const settle = tx((charge, p) => {
  const t = now();
  db.prepare("UPDATE charges SET status='paid', paid_at=?, date_paid=?, tracking_key=?, pey_tx=COALESCE(pey_tx,?) WHERE id=?")
    .run(t, p.datePaid || null, (p.metadata && p.metadata.trackingKey) || null, p.transactionId || null, charge.id);
  const o = orders.get(charge.order_id);
  let flagged = 0;
  if (o.status === 'open') {
    for (const l of db.prepare("SELECT * FROM order_items WHERE order_id=? AND status='held'").all(o.id)) {
      db.prepare('UPDATE live_items SET held=held-?, sold=sold+? WHERE id=?').run(l.qty, l.qty, l.live_item_id);
      db.prepare("UPDATE order_items SET status='sold' WHERE id=?").run(l.id);
    }
  } else {
    for (const l of db.prepare("SELECT * FROM order_items WHERE order_id=? AND status='released'").all(o.id)) {
      const ok = db.prepare('UPDATE live_items SET sold=sold+? WHERE id=? AND stock-held-sold>=?').run(l.qty, l.live_item_id, l.qty).changes;
      if (ok) db.prepare("UPDATE order_items SET status='sold' WHERE id=?").run(l.id);
      else flagged = 1;
    }
  }
  db.prepare("UPDATE orders SET status='paid', paid_at=?, cancel_pending=0, flagged=?, updated_at=? WHERE id=?").run(t, flagged, t, o.id);
  audit('pago_confirmado', { live_id: o.live_id, client_id: o.client_id, order_id: o.id, detail: `Cobro ${charge.id} $${p.amount} rastreo ${(p.metadata && p.metadata.trackingKey) || '-'}${flagged ? ' · REVISAR: pago sin pieza disponible' : ''}` });
  return { order: orders.get(o.id), flagged };
});

function onPaid(p) {
  const ext = (p.metadata && p.metadata.externalMetadata) || {};
  let charge = ext.chargeId ? db.prepare('SELECT * FROM charges WHERE id=?').get(Number(ext.chargeId)) : null;
  if (!charge && p.transactionId) charge = db.prepare('SELECT * FROM charges WHERE pey_tx=?').get(p.transactionId);
  if (!charge) {
    audit('pago_desconocido', { detail: JSON.stringify(p).slice(0, 500) });
    return { unknown: true };
  }
  if (charge.status === 'paid') return { duplicate: true };
  const amountOk = Math.abs(Number(p.amount) - charge.amount) < 0.005;
  const txOk = !p.transactionId || !charge.pey_tx || p.transactionId === charge.pey_tx;
  const refOk = p.numRef === undefined || p.numRef === null || String(p.numRef) === String(charge.num_ref);
  if (!amountOk || !txOk || !refOk) {
    const o = orders.get(charge.order_id);
    audit('pago_inconsistente', { live_id: o.live_id, client_id: o.client_id, order_id: o.id, detail: `Cobro ${charge.id}: monto ${p.amount} (esperado ${charge.amount}), operación ${p.transactionId}, referencia ${p.numRef}. No se confirmó.` });
    console.error(`pago inconsistente para el cobro ${charge.id}; no se confirmó`);
    bus.emit('panel', { type: 'orders' });
    return { mismatch: true };
  }
  const r = settle(charge, p);
  notify().paid(r.order.client_id, r.order.id, db.prepare('SELECT * FROM charges WHERE id=?').get(charge.id), r.flagged);
  require('./lives').emit();
  bus.emit('panel', { type: 'orders', paid: r.order.id });
  return { ok: true };
}

function sweep() {
  const t = now();
  const due = db.prepare("SELECT * FROM charges WHERE status IN ('pending','uncertain','creating') AND expires_at+?<?").all(cfg.charge.expiryMarginMs, t);
  for (const ch of due) {
    db.prepare("UPDATE charges SET status='expired' WHERE id=? AND status IN ('pending','uncertain','creating')").run(ch.id);
    console.log(`pey cobro ${ch.id} venció sin aviso de pago`);
    const o = orders.get(ch.order_id);
    audit('cobro_vencido', { live_id: o.live_id, client_id: o.client_id, order_id: o.id, detail: `Cobro ${ch.id}` });
    if (o.status !== 'open') continue;
    if (o.charges_count >= cfg.charge.maxPerOrder && !o.cancel_pending) {
      clients.markSuspect(o.client_id);
      notify().suspect(o.client_id);
    } else if (!o.cancel_pending) {
      notify().chargeExpired(o.client_id, o.id);
    }
    bus.emit('panel', { type: 'orders' });
  }
}

module.exports = { startPay, create, onPaid, sweep, payableOrder, clientActiveCharge };
