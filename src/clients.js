const { db, tx, now, audit } = require('./db');
const { bus } = require('./bus');

const LEVELS = ['nuevo', 'frecuente', 'vip'];
const levelRank = (l) => LEVELS.indexOf(l);

const get = (id) => db.prepare('SELECT * FROM clients WHERE id=?').get(id);
const byExt = (channel, ext) => db.prepare('SELECT * FROM clients WHERE channel=? AND ext_id=?').get(channel, ext);

function upsert(channel, ext, name) {
  const c = byExt(channel, ext);
  if (c) {
    if (name && !c.name) db.prepare('UPDATE clients SET name=? WHERE id=?').run(name, c.id);
    return get(c.id);
  }
  const r = db.prepare('INSERT INTO clients(channel,ext_id,name,created_at) VALUES(?,?,?,?)').run(channel, ext, name || null, now());
  return get(r.lastInsertRowid);
}

function stats(id) {
  const o = db.prepare(`SELECT
      SUM(status='paid') paid, SUM(status='expired') expired, SUM(status='cancelled') cancelled, SUM(status='cancelled' AND closed_reason='Cancelado por cliente') byClient
    FROM orders WHERE client_id=?`).get(id);
  const amt = db.prepare(`SELECT COALESCE(SUM(oi.qty*oi.price),0) a FROM order_items oi JOIN orders o ON o.id=oi.order_id
    WHERE o.client_id=? AND o.status='paid' AND oi.status='sold'`).get(id).a;
  return { paid: o.paid || 0, expired: o.expired || 0, cancelled: o.cancelled || 0, byClient: o.byClient || 0, amount: amt };
}

function score(c) {
  const s = stats(c.id);
  const value = 10 * s.paid + Math.min(30, Math.floor(s.amount / 100)) - 15 * s.expired - 10 * s.cancelled - 30 * c.suspect_count;
  const level = c.vip || value >= 60 ? 'vip' : value >= 20 ? 'frecuente' : 'nuevo';
  return { value, level, ...s };
}

function setStatus(id, status, by = 'vendedor') {
  const c = get(id);
  if (!c || c.status === status) return c;
  db.prepare('UPDATE clients SET status=? WHERE id=?').run(status, id);
  if (status === 'normal' && c.status === 'suspect') {
    db.prepare("UPDATE orders SET charges_count=0 WHERE client_id=? AND status='open'").run(id);
  }
  audit('cliente_' + status, { client_id: id, detail: `${c.name || 'Cliente'}: ${c.status} → ${status} (${by})` });
  bus.emit('panel', { type: 'clients' });
  return get(id);
}

const markSuspect = tx((id, detail = 'Pasó a sospechoso: dejó vencer el máximo de cobros de un pedido') => {
  const r = db.prepare("UPDATE clients SET status='suspect', suspect_count=suspect_count+1 WHERE id=? AND status='normal'").run(id);
  if (r.changes) audit('cliente_suspect', { client_id: id, detail });
});

function setVip(id, vip) {
  db.prepare('UPDATE clients SET vip=? WHERE id=?').run(vip ? 1 : 0, id);
  audit('cliente_vip', { client_id: id, detail: vip ? 'Marcado como VIP' : 'VIP retirado' });
}

function setConv(id, state, data) {
  db.prepare('UPDATE clients SET conv_state=?, conv_data=? WHERE id=?').run(state, data ? JSON.stringify(data) : null, id);
}

function list() {
  return db.prepare("SELECT * FROM clients WHERE status!='deleted' ORDER BY id DESC").all().map((c) => ({ ...c, score: score(c) }));
}

const simulated = (c) => require('./config').pey.mock || (c && c.channel === 'sim' && c.sim_mode !== 'jurado');

module.exports = { simulated, LEVELS, levelRank, get, byExt, upsert, score, stats, setStatus, markSuspect, setVip, setConv, list };
