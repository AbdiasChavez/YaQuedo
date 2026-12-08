const { db, tx, now, audit } = require('./db');
const { bus } = require('./bus');

const emit = () => {
  bus.emit('live', {});
  bus.emit('panel', { type: 'live' });
};

const products = {
  list: () => db.prepare('SELECT * FROM products WHERE archived=0 ORDER BY id').all(),
  create({ name, price, stock, photo }) {
    const r = db.prepare('INSERT INTO products(name,price,stock,photo,created_at) VALUES(?,?,?,?,?)').run(name, +price, +stock || 0, photo || null, now());
    return db.prepare('SELECT * FROM products WHERE id=?').get(r.lastInsertRowid);
  },
  update(id, { name, price, stock, photo }) {
    db.prepare('UPDATE products SET name=COALESCE(?,name), price=COALESCE(?,price), stock=COALESCE(?,stock), photo=COALESCE(?,photo) WHERE id=?')
      .run(name ?? null, price ?? null, stock ?? null, photo ?? null, id);
  },
  archive: (id) => db.prepare('UPDATE products SET archived=1 WHERE id=?').run(id),
};

const get = (id) => db.prepare('SELECT * FROM lives WHERE id=?').get(id);
const active = () => db.prepare("SELECT * FROM lives WHERE status='live' ORDER BY id DESC LIMIT 1").get();
const openAll = () => db.prepare("SELECT * FROM lives WHERE status='live' ORDER BY id").all();
const listShown = () => db.prepare("SELECT * FROM lives WHERE archived=0 AND (status IN ('draft','live') OR id IN (SELECT id FROM lives WHERE status='closed' AND archived=0 ORDER BY closed_at DESC LIMIT 3)) ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, id DESC").all();
const current = () => db.prepare("SELECT * FROM lives WHERE status IN ('draft','live') AND archived=0 ORDER BY id DESC LIMIT 1").get()
  || db.prepare("SELECT * FROM lives WHERE archived=0 ORDER BY id DESC LIMIT 1").get();

const CONFIG = ['title', 'pay_window_min', 'quick_hold_min', 'threshold_type', 'threshold_value', 'max_unpaid', 'score_priority', 'score_min_level', 'waitlist_priority', 'notify_cancel'];
const LIMITS = { pay_window_min: [10, 1380], quick_hold_min: [0, 1380], threshold_value: [0, 1e9], max_unpaid: [1, 1000] };

function clean(cfg) {
  const out = {};
  for (const k of CONFIG) {
    if (cfg[k] === undefined || cfg[k] === null || cfg[k] === '') continue;
    let v = cfg[k];
    if (k !== 'title' && k !== 'threshold_type' && k !== 'score_min_level') v = Number(v);
    if (LIMITS[k]) v = Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], v));
    if (k === 'threshold_type' && !['pieces', 'items', 'amount'].includes(v)) continue;
    if (k === 'score_min_level' && !['frecuente', 'vip'].includes(v)) continue;
    out[k] = v;
  }
  return out;
}

function create(cfg = {}) {
  const c = clean({ title: 'Live', ...cfg });
  const keys = Object.keys(c);
  const r = db.prepare(`INSERT INTO lives(${keys.join(',')},created_at) VALUES(${keys.map(() => '?').join(',')},?)`).run(...keys.map((k) => c[k]), now());
  emit();
  return get(r.lastInsertRowid);
}

function configure(id, cfg) {
  const c = clean(cfg);
  const keys = Object.keys(c);
  if (keys.length) db.prepare(`UPDATE lives SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`).run(...keys.map((k) => c[k]), id);
  emit();
  return get(id);
}

const items = (liveId) => db.prepare('SELECT *, stock-held-sold AS available FROM live_items WHERE live_id=? ORDER BY code').all(liveId);
const itemByCode = (liveId, code) => db.prepare('SELECT *, stock-held-sold AS available FROM live_items WHERE live_id=? AND code=?').get(liveId, code);
const item = (id) => db.prepare('SELECT *, stock-held-sold AS available FROM live_items WHERE id=?').get(id);

const linkProduct = tx((liveId, productId, stock) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(productId);
  if (!p) throw new Error('Producto no encontrado');
  const code = (db.prepare('SELECT MAX(code) m FROM live_items WHERE live_id=?').get(liveId).m || 0) + 1;
  db.prepare('INSERT INTO live_items(live_id,product_id,code,name,price,stock) VALUES(?,?,?,?,?,?)')
    .run(liveId, productId, code, p.name, p.price, stock ?? p.stock);
  audit('producto_vinculado', { live_id: liveId, detail: `#${code} ${p.name}` });
  return code;
});

function updateItem(id, { stock, active: act, price }) {
  const it = item(id);
  if (!it) throw new Error('Producto del live no encontrado');
  if (stock !== undefined) {
    db.prepare('UPDATE live_items SET stock=? WHERE id=?').run(Math.max(0, +stock), id);
    audit('stock_ajustado', { live_id: it.live_id, detail: `#${it.code} ${it.name}: ${it.stock} → ${stock}` });
  }
  if (act !== undefined) db.prepare('UPDATE live_items SET active=? WHERE id=?').run(act ? 1 : 0, id);
  if (price !== undefined) db.prepare('UPDATE live_items SET price=? WHERE id=?').run(+price, id);
  emit();
  return item(id);
}

function start(id) {
  const clash = require('./places').conflict(get(id));
  if (clash) throw new Error(clash);
  db.prepare("UPDATE lives SET status='live', started_at=COALESCE(started_at,?), closed_at=NULL WHERE id=?").run(now(), id);
  audit('live_iniciado', { live_id: id, detail: get(id).title });
  emit();
  return get(id);
}

function pinnedText(live) {
  const list = items(live.id).filter((i) => i.active).map((i) => `#${i.code} ${i.name} $${i.price}`).join('\n');
  const backup = '\n¿No te respondimos? Escríbenos a m.me/genérico con el mismo formato.';
  return `🛍️ Para pedir comenta: QUIERO #código\nEjemplo: QUIERO #3, o QUIERO 2 #3 para dos piezas\nTe respondemos por Messenger con tu pedido y tu pago. Solo tomamos pedidos mientras la venta esté abierta.${backup}\n\n${list}`;
}

module.exports = { products, get, active, openAll, listShown, current, create, configure, items, item, itemByCode, linkProduct, updateItem, start, pinnedText, emit };
