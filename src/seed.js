const { db, now } = require('./db');
const lives = require('./lives');

const CATALOG = [
  ['Blusa de manta bordada', 250, 3],
  ['Vestido floral', 380, 2],
  ['Bolsa tejida', 320, 4],
  ['Aretes de filigrana', 150, 6],
  ['Rebozo de algodón', 450, 1],
  ['Sandalias de piel', 290, 2],
];

function historyLive() {
  let l = db.prepare("SELECT * FROM lives WHERE title='Lives anteriores' AND archived=1").get();
  if (l) return l;
  const t = now() - 14 * 86400000;
  const r = db.prepare("INSERT INTO lives(title,status,created_at,started_at,closed_at,archived) VALUES('Lives anteriores','closed',?,?,?,1)").run(t, t, t + 3600000);
  l = lives.get(r.lastInsertRowid);
  CATALOG.forEach(([name, price], i) => db.prepare('INSERT INTO live_items(live_id,code,name,price,stock,sold) VALUES(?,?,?,?,100,0)').run(l.id, i + 1, name, price));
  return l;
}

function seedHistory(clientId, paidOrders) {
  const h = historyLive();
  const items = lives.items(h.id);
  for (let i = 0; i < paidOrders; i++) {
    const t = now() - (paidOrders - i) * 3 * 86400000;
    const o = db.prepare("INSERT INTO orders(live_id,client_id,status,tier,created_at,updated_at,paid_at) VALUES(?,?,'paid','priority',?,?,?)").run(h.id, clientId, t, t, t).lastInsertRowid;
    for (const it of [items[i % items.length], items[(i + 2) % items.length]]) {
      db.prepare("INSERT INTO order_items(order_id,live_item_id,qty,price,status,created_at) VALUES(?,?,1,?,'sold',?)").run(o, it.id, it.price, t);
    }
  }
}

function run() {
  if (!db.prepare('SELECT COUNT(*) n FROM products').get().n) {
    CATALOG.forEach(([name, price, stock]) => lives.products.create({ name, price, stock }));
    const add = (ext, name, n, vip) => {
      const id = db.prepare("INSERT INTO clients(channel,ext_id,name,vip,created_at) VALUES('seed',?,?,?,?)").run(ext, name, vip ? 1 : 0, now()).lastInsertRowid;
      seedHistory(id, n);
    };
    add('lupita', 'Lupita Ramírez', 3, 0);
    add('chema', 'Don Chema', 1, 1);
    add('karla', 'Karla Méndez', 1, 0);
  }
  if (require('./config').demoAutoLive && !db.prepare("SELECT id FROM lives WHERE status IN ('draft','live') AND archived=0").get()) {
    const l = lives.create({ title: 'Venta de demostración' });
    for (const p of lives.products.list()) lives.linkProduct(l.id, p.id, p.stock);
    lives.start(l.id);
  }
}

module.exports = { run, seedHistory };
