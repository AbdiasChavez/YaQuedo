const { db, tx, now, audit } = require('./db');
const { bus } = require('./bus');
const lives = require('./lives');
const clients = require('./clients');

const MIN = 60000;
const notify = () => require('./notify');

const get = (id) => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
const lines = (orderId) => db.prepare(`SELECT oi.*, li.code, li.name FROM order_items oi JOIN live_items li ON li.id=oi.live_item_id
  WHERE oi.order_id=? AND oi.status IN ('held','sold') ORDER BY oi.id`).all(orderId);
const total = (orderId) => lines(orderId).reduce((s, l) => s + l.qty * l.price, 0);
const activeCharge = (orderId) => db.prepare("SELECT * FROM charges WHERE order_id=? AND status IN ('creating','pending','uncertain') ORDER BY id DESC LIMIT 1").get(orderId);
const openOrders = (clientId, liveId) => db.prepare("SELECT * FROM orders WHERE client_id=? AND live_id=? AND status='open' ORDER BY id").all(clientId, liveId);

function metrics(orderId) {
  const ls = lines(orderId);
  return { pieces: ls.reduce((s, l) => s + l.qty, 0), items: new Set(ls.map((l) => l.live_item_id)).size, amount: ls.reduce((s, l) => s + l.qty * l.price, 0) };
}

function priorityReason(order, live, client) {
  if (client.vip) return 'vip';
  if (live.score_priority) {
    const lvl = clients.score(client).level;
    if (clients.levelRank(lvl) >= clients.levelRank(live.score_min_level)) return 'score';
  }
  if (live.quick_hold_min === 0) return 'sin_limite';
  const m = metrics(order.id);
  const v = live.threshold_type === 'amount' ? m.amount : live.threshold_type === 'items' ? m.items : m.pieces;
  return v >= live.threshold_value ? 'umbral' : null;
}

function deadline(order, live = lives.get(order.live_id)) {
  let d = order.tier === 'quick' ? order.quick_until : null;
  if (live.status === 'closed') {
    const close = live.closed_at + live.pay_window_min * MIN;
    d = d == null ? close : Math.min(d, close);
  }
  if (d == null) d = Infinity;
  return Math.max(d, order.intent_until || 0, order.grace_until || 0);
}

function retier(orderId) {
  const o = get(orderId);
  const live = lives.get(o.live_id);
  const c = clients.get(o.client_id);
  const tier = priorityReason(o, live, c) ? 'priority' : 'quick';
  if (tier === o.tier) return { changed: false, tier };
  const quickUntil = tier === 'quick' ? now() + live.quick_hold_min * MIN : null;
  db.prepare('UPDATE orders SET tier=?, quick_until=?, updated_at=? WHERE id=?').run(tier, quickUntil, now(), orderId);
  return { changed: true, tier };
}

function currentOrder(client, live) {
  const open = openOrders(client.id, live.id).filter((o) => !activeCharge(o.id) && !o.cancel_pending);
  if (open.length) return open[open.length - 1];
  const t = now();
  const r = db.prepare("INSERT INTO orders(live_id,client_id,tier,quick_until,created_at,updated_at) VALUES(?,?,'quick',?,?,?)")
    .run(live.id, client.id, t + live.quick_hold_min * MIN, t, t);
  const o = get(r.lastInsertRowid);
  if (live.status === 'closed') db.prepare('UPDATE orders SET grace_until=? WHERE id=?').run(t + Math.max(live.quick_hold_min, 15) * MIN, o.id);
  return get(o.id);
}

const unpaidPieces = (clientId, liveId) => db.prepare(`SELECT COALESCE(SUM(oi.qty),0) n FROM order_items oi JOIN orders o ON o.id=oi.order_id
  WHERE o.client_id=? AND o.live_id=? AND o.status='open' AND oi.status='held'`).get(clientId, liveId).n;

const hold = tx((clientId, liveId, code, qty = 1) => {
  const live = lives.get(liveId);
  const client = clients.get(clientId);
  const it = lives.itemByCode(liveId, code);
  if (!it || !it.active) return { error: 'code', codes: lives.items(liveId).filter((i) => i.active).map((i) => i.code) };
  qty = Math.max(1, Math.min(50, qty | 0));
  const room = live.max_unpaid - unpaidPieces(clientId, liveId);
  if (room <= 0) return { error: 'max', max: live.max_unpaid };
  const want = Math.min(qty, room);
  const got = Math.min(want, it.available);
  const waitQty = want - got;
  let order = null;
  let tierChange = null;
  if (got > 0) {
    const upd = db.prepare('UPDATE live_items SET held=held+? WHERE id=? AND stock-held-sold>=?').run(got, it.id, got);
    if (upd.changes !== 1) return { error: 'race' };
    order = currentOrder(client, live);
    const same = db.prepare("SELECT * FROM order_items WHERE order_id=? AND live_item_id=? AND status='held'").get(order.id, it.id);
    if (same) db.prepare('UPDATE order_items SET qty=qty+? WHERE id=?').run(got, same.id);
    else db.prepare('INSERT INTO order_items(order_id,live_item_id,qty,price,created_at) VALUES(?,?,?,?,?)').run(order.id, it.id, got, it.price, now());
    db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(now(), order.id);
    tierChange = retier(order.id);
    order = get(order.id);
    audit('apartado', { live_id: liveId, client_id: clientId, order_id: order.id, detail: `#${it.code} ${it.name} x${got}` });
  }
  if (waitQty > 0) {
    db.prepare('INSERT INTO waitlist(live_item_id,client_id,qty,created_at) VALUES(?,?,?,?)').run(it.id, clientId, waitQty, now());
    audit('lista_espera', { live_id: liveId, client_id: clientId, detail: `#${it.code} ${it.name} x${waitQty}` });
  }
  return { ok: true, item: it, got, waitQty, capped: qty > want, order, tierChange };
});

function afterChange(liveId) {
  lives.emit();
  bus.emit('panel', { type: 'orders' });
}

const releaseItems = tx((orderId, status, reason) => {
  const o = get(orderId);
  const held = db.prepare("SELECT * FROM order_items WHERE order_id=? AND status='held'").all(orderId);
  for (const l of held) {
    db.prepare('UPDATE live_items SET held=held-? WHERE id=?').run(l.qty, l.live_item_id);
    db.prepare("UPDATE order_items SET status='released' WHERE id=?").run(l.id);
  }
  db.prepare('UPDATE orders SET status=?, closed_reason=?, cancel_pending=0, updated_at=? WHERE id=?').run(status, reason, now(), orderId);
  audit('pedido_' + status, { live_id: o.live_id, client_id: o.client_id, order_id: orderId, detail: reason });
  return held.map((l) => l.live_item_id);
});

function processWaitlist(liveItemId) {
  const it = lives.item(liveItemId);
  if (!it) return;
  const live = lives.get(it.live_id);
  let entries = db.prepare(`SELECT w.*, c.status cstatus FROM waitlist w JOIN clients c ON c.id=w.client_id
    WHERE w.live_item_id=? AND w.status='waiting' ORDER BY w.created_at`).all(liveItemId);
  if (live.waitlist_priority) {
    entries = entries.map((e) => ({ ...e, sc: clients.score(clients.get(e.client_id)).value })).sort((a, b) => b.sc - a.sc || a.created_at - b.created_at);
  }
  for (const e of entries) {
    if (lives.item(liveItemId).available <= 0) break;
    if (e.cstatus === 'blocked') {
      db.prepare("UPDATE waitlist SET status='dropped' WHERE id=?").run(e.id);
      continue;
    }
    const r = hold(e.client_id, it.live_id, it.code, e.qty);
    if (r.ok && r.got > 0) {
      const rest = e.qty - r.got;
      if (rest > 0) db.prepare('UPDATE waitlist SET qty=? WHERE id=?').run(rest, e.id);
      else db.prepare("UPDATE waitlist SET status='done' WHERE id=?").run(e.id);
      notify().fromWaitlist(e.client_id, r);
    } else if (r.error) {
      db.prepare("UPDATE waitlist SET status='dropped' WHERE id=?").run(e.id);
    }
  }
}

function release(orderId, status, reason) {
  const freed = releaseItems(orderId, status, reason);
  for (const id of new Set(freed)) processWaitlist(id);
  afterChange();
}

function cancel(orderId, { notifyClient = true, by = 'vendedor' } = {}) {
  const o = get(orderId);
  if (!o || o.status !== 'open') return { error: 'estado' };
  if (activeCharge(orderId)) {
    db.prepare('UPDATE orders SET cancel_pending=1, updated_at=? WHERE id=?').run(now(), orderId);
    audit('cancelacion_programada', { live_id: o.live_id, client_id: o.client_id, order_id: orderId, detail: `Se cancelará al vencer el cobro (${by})` });
    afterChange();
    return { pending: true };
  }
  release(orderId, 'cancelled', `Cancelado por ${by}`);
  if (notifyClient && lives.get(o.live_id).notify_cancel) notify().cancelled(o.client_id, orderId);
  return { ok: true };
}

const cancelItem = tx((orderItemId) => {
  const l = db.prepare('SELECT * FROM order_items WHERE id=?').get(orderItemId);
  if (!l || l.status !== 'held') return { error: 'estado' };
  const o = get(l.order_id);
  if (activeCharge(o.id)) return { error: 'cobro_activo' };
  db.prepare('UPDATE live_items SET held=held-? WHERE id=?').run(l.qty, l.live_item_id);
  db.prepare("UPDATE order_items SET status='released' WHERE id=?").run(l.id);
  const left = db.prepare("SELECT COUNT(*) n FROM order_items WHERE order_id=? AND status='held'").get(o.id).n;
  if (!left) db.prepare("UPDATE orders SET status='cancelled', closed_reason='Cancelado por vendedor', updated_at=? WHERE id=?").run(now(), o.id);
  else retier(o.id);
  audit('pieza_cancelada', { live_id: o.live_id, client_id: o.client_id, order_id: o.id, detail: `Pieza ${l.live_item_id} x${l.qty}` });
  return { ok: true, liveItemId: l.live_item_id, order: o };
});

function cancelLine(orderItemId) {
  const r = cancelItem(orderItemId);
  if (r.ok) {
    processWaitlist(r.liveItemId);
    afterChange();
    if (lives.get(r.order.live_id).notify_cancel) notify().itemCancelled(r.order.client_id, r.order.id);
  }
  return r;
}

function block(clientId) {
  clients.setStatus(clientId, 'blocked');
  db.prepare("UPDATE waitlist SET status='dropped' WHERE client_id=? AND status='waiting'").run(clientId);
  const open = db.prepare("SELECT id FROM orders WHERE client_id=? AND status='open'").all(clientId);
  for (const o of open) cancel(o.id, { notifyClient: false, by: 'bloqueo' });
  afterChange();
}

function forget(clientId) {
  const c = clients.get(clientId);
  if (!c || c.status === 'deleted') return { error: 'No existe ese cliente' };
  const busy = db.prepare("SELECT 1 FROM charges ch JOIN orders o ON o.id=ch.order_id WHERE o.client_id=? AND ch.status IN ('creating','pending','uncertain')").get(clientId);
  if (busy) return { error: 'Tiene un cobro en curso. Espera a que se pague o venza para eliminarlo.' };
  db.prepare("UPDATE waitlist SET status='dropped' WHERE client_id=? AND status='waiting'").run(clientId);
  for (const o of db.prepare("SELECT id FROM orders WHERE client_id=? AND status='open'").all(clientId)) cancel(o.id, { notifyClient: false, by: 'cliente eliminado' });
  db.transaction(() => {
    db.prepare("UPDATE clients SET name='Cliente eliminado', phone=NULL, address=NULL, fb_user_id=NULL, conv_state=NULL, conv_data=NULL, ext_id=?, status='deleted', vip=0 WHERE id=?").run('eliminado-' + clientId, clientId);
    db.prepare('UPDATE orders SET phone=NULL, address=NULL WHERE client_id=?').run(clientId);
    db.prepare("UPDATE charges SET phone='' WHERE order_id IN (SELECT id FROM orders WHERE client_id=?)").run(clientId);
    db.prepare('DELETE FROM sim_messages WHERE client_id=?').run(clientId);
  })();
  audit('cliente_eliminado', { client_id: clientId, detail: 'Datos personales borrados a petición; pagos conservados sin datos de contacto' });
  afterChange();
  return { ok: true };
}

function consolidate(clientId) {
  for (const { live_id } of db.prepare("SELECT DISTINCT live_id FROM orders WHERE client_id=? AND status='open'").all(clientId)) {
    const os = openOrders(clientId, live_id).filter((o) => !activeCharge(o.id) && !o.cancel_pending);
    if (os.length < 2) continue;
    const target = os[os.length - 1];
    db.transaction(() => {
      for (const o of os) {
        if (o.id === target.id) continue;
        for (const it of db.prepare("SELECT * FROM order_items WHERE order_id=? AND status='held'").all(o.id)) {
          const same = db.prepare("SELECT id FROM order_items WHERE order_id=? AND live_item_id=? AND status='held'").get(target.id, it.live_item_id);
          if (same) {
            db.prepare('UPDATE order_items SET qty=qty+? WHERE id=?').run(it.qty, same.id);
            db.prepare('DELETE FROM order_items WHERE id=?').run(it.id);
          } else db.prepare('UPDATE order_items SET order_id=? WHERE id=?').run(target.id, it.id);
        }
        db.prepare("UPDATE orders SET status='cancelled', updated_at=? WHERE id=?").run(now(), o.id);
        audit('pedidos_unidos', { live_id, client_id: clientId, order_id: target.id, detail: `Pedido ${o.id} unido al ${target.id}` });
      }
    })();
    retier(target.id);
    afterChange(live_id);
  }
}

function summaryData(clientId, liveId) {
  const live = lives.get(liveId);
  const os = openOrders(clientId, liveId).map((o) => ({ ...o, lines: lines(o.id), total: total(o.id), deadline: deadline(o, live), charge: activeCharge(o.id) }));
  const paid = db.prepare("SELECT * FROM orders WHERE client_id=? AND live_id=? AND status='paid' ORDER BY id").all(clientId, liveId)
    .map((o) => ({ ...o, lines: lines(o.id), total: total(o.id) }));
  return { live, open: os.filter((o) => o.lines.length), paid };
}

function close(liveId) {
  db.prepare("UPDATE lives SET status='closed', closed_at=? WHERE id=?").run(now(), liveId);
  audit('live_cerrado', { live_id: liveId, detail: (db.prepare('SELECT title FROM lives WHERE id=?').get(liveId) || {}).title });
  const ids = db.prepare("SELECT DISTINCT client_id FROM orders WHERE live_id=? AND status='open'").all(liveId);
  for (const { client_id } of ids) notify().closingSummary(client_id, liveId);
  afterChange();
  return lives.get(liveId);
}

function sweep() {
  const t = now();
  const open = db.prepare("SELECT o.* FROM orders o WHERE o.status='open'").all();
  for (const o of open) {
    if (activeCharge(o.id)) continue;
    const hasItems = db.prepare("SELECT COUNT(*) n FROM order_items WHERE order_id=? AND status='held'").get(o.id).n;
    if (!hasItems) {
      if (t - o.created_at > 60 * MIN) db.prepare("UPDATE orders SET status='cancelled', closed_reason='Sin piezas' WHERE id=?").run(o.id);
      continue;
    }
    if (o.cancel_pending) {
      release(o.id, 'cancelled', 'Cancelado por vendedor (al vencer el cobro)');
      if (lives.get(o.live_id).notify_cancel) notify().cancelled(o.client_id, o.id);
      continue;
    }
    if (deadline(o) < t) {
      release(o.id, 'expired', 'Plazo de pago vencido');
      notify().expired(o.client_id, o.id);
    }
  }
}

function listPending() {
  return db.prepare(`SELECT o.*, c.name cname, c.status cstatus, c.phone cphone, c.sim_mode csim, l.title lname FROM orders o JOIN clients c ON c.id=o.client_id JOIN lives l ON l.id=o.live_id
    WHERE o.status='open' ORDER BY o.id DESC`).all()
    .map((o) => ({ ...o, lines: lines(o.id), total: total(o.id), deadline: deadline(o), charge: activeCharge(o.id) || null }))
    .filter((o) => o.lines.length);
}

function listPaid() {
  return db.prepare(`SELECT o.*, c.name cname, c.phone cphone, c.sim_mode csim, l.title lname FROM orders o JOIN clients c ON c.id=o.client_id JOIN lives l ON l.id=o.live_id
    WHERE o.status='paid' AND l.archived=0 ORDER BY o.paid_at DESC`).all()
    .map((o) => ({ ...o, lines: lines(o.id), total: total(o.id), charge: db.prepare("SELECT * FROM charges WHERE order_id=? AND status='paid' ORDER BY id DESC LIMIT 1").get(o.id) }));
}

module.exports = { get, lines, total, metrics, deadline, retier, activeCharge, openOrders, hold, release, processWaitlist, cancel, cancelLine, block, forget, consolidate, summaryData, close, sweep, listPending, listPaid, priorityReason };
