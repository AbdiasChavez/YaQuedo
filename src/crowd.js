const { db, now } = require('./db');
const { bus } = require('./bus');
const clients = require('./clients');
const lives = require('./lives');

const NAMES = ['Lupita Ramos', 'Rosa Jiménez', 'Beto Cruz', 'Dani Toledo', 'Sofi Matus', 'Toño Pineda', 'Isa Orozco', 'Paty Luis', 'Fer Santiago', 'Male Vicente', 'Chuy Regalado', 'Nayeli Gómez'];
const STREETS = ['Calle Hidalgo 14, Centro, 70110, Ixtepec, Oaxaca', 'Av. Juárez 220, Cheguigo, 70000, Juchitán de Zaragoza, Oaxaca', 'Calle 5 de Mayo 8, Guichivere, 70760, Santo Domingo Tehuantepec, Oaxaca', 'Recojo en tienda'];
const WINDOW = 20 * 60000;

let lastJury = 0;
let timer = null;
let settle = null;
let recent = [];

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function touch() {
  lastJury = Date.now();
  if (!timer) schedule(rand(4000, 9000));
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(tick, ms);
}

function botClient() {
  const free = NAMES.filter((n) => !recent.includes(n));
  const name = pick(free.length ? free : NAMES);
  recent = [name, ...recent].slice(0, 5);
  const c = clients.upsert('sim', 'bot-' + name.toLowerCase().replace(/[^a-z]/g, ''), name);
  if (c.sim_mode !== 'bot') db.prepare("UPDATE clients SET sim_mode='bot' WHERE id=?").run(c.id);
  return clients.get(c.id);
}

async function tick() {
  timer = null;
  if (Date.now() - lastJury > WINDOW) return;
  const live = lives.active();
  if (live) {
    try {
      await order(live);
    } catch (e) {
      console.error('crowd:', e.message);
    }
  }
  schedule(rand(14000, 48000));
}

async function order(live) {
  const items = lives.items(live.id).filter((i) => i.active && i.available >= 3);
  if (!items.length) return;
  const it = pick(items);
  const qty = it.available >= 5 && Math.random() < 0.3 ? 2 : 1;
  const c = botClient();
  if (c.status !== 'normal') return;
  const text = qty > 1 ? `QUIERO ${qty} #${it.code}` : Math.random() < 0.5 ? `QUIERO #${it.code}` : `quiero #${it.code}`;
  const places = require('./places');
  const t = places.target(live);
  const scope = places.scopeOf(live);
  const place = scope === 'page' ? pick(['live', 'reel', 'post']) : t && t.kind === 'sim' ? t.place : null;
  if (!place) return;
  bus.emit('comments', { name: c.name.split(' ')[0], text, at: now(), bot: true, place });
  await require('./bot').handleComment(c, text, { place });
  if (Math.random() < 0.68) setTimeout(() => pay(c.id).catch((e) => console.error('crowd pay:', e.message)), rand(25000, 80000));
}

async function pay(clientId) {
  const charges = require('./charges');
  const c = clients.get(clientId);
  if (!c || c.status !== 'normal') return;
  const start = charges.startPay(clientId);
  if (!start || !start.ok) return;
  const phone = c.phone || '97100000' + String(10 + (clientId % 89));
  const address = c.address || pick(STREETS);
  db.prepare('UPDATE clients SET phone=COALESCE(phone,?), address=COALESCE(address,?) WHERE id=?').run(phone, address, clientId);
  const r = await charges.create(start.order.id, phone, address);
  if (!r.ok || !r.charge) return;
  setTimeout(() => settle && settle(r.charge.id), rand(6000, 20000));
}

function init(opts) {
  settle = opts.settle;
}

module.exports = { init, touch };
