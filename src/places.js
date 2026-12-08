const { db, audit } = require('./db');
const cfg = require('./config').meta;

const SIM = [
  { key: 'sim:live', kind: 'sim', place: 'live', type: 'live', title: 'Live de la tienda en el simulador', thumb: '/live-escena.svg', url: '/simulador', sim: true },
  { key: 'sim:reel', kind: 'sim', place: 'reel', type: 'reel', title: 'Reel de la tienda en el simulador', thumb: '/reel-escena.svg', url: '/simulador', sim: true },
  { key: 'sim:post', kind: 'sim', place: 'post', type: 'post', title: 'Publicación de la tienda en el simulador', thumb: '/post-foto.svg', url: '/simulador', sim: true },
];

const variants = (id) => {
  const s = String(id || '');
  return s ? [s, s.split('_').pop()] : [];
};

// Publicaciones enlazadas a una venta (puede ser más de una).
function targets(live) {
  if (!live || !live.target) return [];
  try {
    const t = JSON.parse(live.target);
    return Array.isArray(t) ? t : t ? [t] : [];
  } catch {
    return [];
  }
}

function matches(t, src) {
  if (src.place) return t.kind === 'sim' && t.place === src.place;
  if (t.kind !== 'fb') return false;
  const mine = (t.ids || []).flatMap(variants);
  return (src.ids || []).flatMap(variants).some((x) => mine.includes(x));
}

// Una venta atiende solo los comentarios de las publicaciones que tiene enlazadas.
const accepts = (live, src = {}) => targets(live).some((t) => matches(t, src));

const keyOf = (t) => t.key || (t.ids && 'fb:' + t.ids[0]) || t.place;
const describe = (t) => `${t.type === 'live' ? 'el live' : t.type === 'reel' ? 'el reel' : 'la publicación'} "${String(t.title).slice(0, 50)}"`;

// Una publicación solo puede estar en una venta abierta.
function conflict(live, ts = targets(live)) {
  const mine = ts.map(keyOf);
  if (!mine.length) return null;
  for (const o of db.prepare("SELECT * FROM lives WHERE status='live' AND id!=?").all(live.id)) {
    const t = targets(o).find((x) => mine.includes(keyOf(x)));
    if (t) return `${describe(t).replace(/^./, (c) => c.toUpperCase())} ya está en otra venta abierta: "${o.title}". Ciérrala o quita esa publicación.`;
  }
  return null;
}

const route = (src = {}) => require('./lives').openAll().find((l) => accepts(l, src)) || null;

// Para mensajes directos sin publicación: solo si hay una única venta abierta.
function direct() {
  const open = require('./lives').openAll();
  return open.length === 1 ? open[0] : null;
}

function link(liveId, ts) {
  const live = require('./lives').get(liveId);
  if (!live) throw new Error('Esa venta ya no existe.');
  const list = [...new Map((ts || []).filter(Boolean).map((t) => [keyOf(t), t])).values()].slice(0, 20);
  if (live.status === 'live') {
    const clash = conflict(live, list);
    if (clash) throw new Error(clash);
  }
  db.prepare("UPDATE lives SET scope='post', target=? WHERE id=?").run(list.length ? JSON.stringify(list) : null, liveId);
  audit('venta_lugar', { live_id: liveId, detail: list.length ? `${live.title} se enlazó a ${list.map(describe).join(', ')}` : `${live.title} quedó sin publicaciones enlazadas` });
  require('./lives').emit();
}

const clip = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 140);
let cache = { at: 0, list: [] };
const known = new Map();

async function fbPosts(force) {
  const m = require('./channels/messenger');
  if (!m.enabled() || !cfg.pageId) return [];
  if (!force && Date.now() - cache.at < 60000) return cache.list;
  const out = [];
  const g = (path, q) => m.graphGet(path, q).then((r) => r.data || []);
  const [posts, reels, lv] = await Promise.allSettled([
    g(`${cfg.pageId}/posts`, { fields: 'id,message,created_time,permalink_url,full_picture,status_type', limit: '50' }),
    g(`${cfg.pageId}/video_reels`, { fields: 'id,description,created_time,permalink_url,picture,post_id', limit: '30' })
      .catch(() => g(`${cfg.pageId}/video_reels`, { fields: 'id,description,created_time,permalink_url,picture', limit: '30' })),
    g(`${cfg.pageId}/live_videos`, { fields: 'id,title,description,status,creation_time,permalink_url,video{id,picture}', limit: '15' }),
  ]);
  for (const l of lv.value || []) {
    const ids = [l.id, l.video && l.video.id].filter(Boolean);
    out.push({ kind: 'fb', type: 'live', ids, live: l.status === 'LIVE', title: clip(l.title || l.description) || 'Live sin título', created: Date.parse(l.creation_time) || 0, thumb: (l.video && l.video.picture) || '', url: l.permalink_url ? 'https://www.facebook.com' + l.permalink_url.replace(/^https?:\/\/[^/]+/, '') : '' });
  }
  for (const v of reels.value || []) {
    out.push({ kind: 'fb', type: 'reel', ids: [v.id, v.post_id && `${cfg.pageId}_${v.post_id}`].filter(Boolean), title: clip(v.description) || 'Reel sin descripción', created: Date.parse(v.created_time) || 0, thumb: v.picture || '', url: v.permalink_url ? 'https://www.facebook.com' + v.permalink_url.replace(/^https?:\/\/[^/]+/, '') : '' });
  }
  const taken = new Set(out.flatMap((p) => p.ids.flatMap(variants)));
  for (const p of posts.value || []) {
    if (variants(p.id).some((x) => taken.has(x))) continue;
    const video = /video/.test(p.status_type || '');
    out.push({ kind: 'fb', type: video ? 'reel' : 'post', ids: [p.id], title: clip(p.message) || (video ? 'Video sin descripción' : 'Publicación sin texto'), created: Date.parse(p.created_time) || 0, thumb: p.full_picture || '', url: p.permalink_url || '' });
  }
  for (const r of [posts, reels, lv]) if (r.status === 'rejected') console.warn('meta: no se pudieron leer publicaciones:', r.reason && r.reason.message);
  for (const p of out) {
    p.key = 'fb:' + p.ids[0];
    known.set(p.key, p);
  }
  out.sort((a, b) => (b.live ? 1 : 0) - (a.live ? 1 : 0) || b.created - a.created);
  cache = { at: Date.now(), list: out };
  return out;
}

async function list() {
  const fb = await fbPosts().catch((e) => {
    console.warn('meta: no se pudieron leer publicaciones:', e.message);
    return [];
  });
  return [...fb, ...SIM];
}

function byKey(key) {
  return SIM.find((s) => s.key === key) || known.get(key) || null;
}

const ID_RE = [/\/reel\/(\d+)/, /\/videos\/(?:[^/?]+\/)?(\d+)/, /[?&]v=(\d+)/, /story_fbid=(pfbid\w+|\d+)/, /\/posts\/(pfbid\w+|\d+)/, /\/permalink\/(\d+)/];

async function resolve(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new Error('Ese enlace no es válido.');
  }
  if (!/(^|\.)facebook\.com$|(^|\.)fb\.watch$|(^|\.)fb\.com$/.test(url.hostname)) throw new Error('Pega un enlace de Facebook.');
  const m = require('./channels/messenger');
  if (!m.enabled()) throw new Error('Facebook no está conectado; elige una publicación del simulador.');
  let href = url.href;
  if (/fb\.watch$/.test(url.hostname) || /^\/share\//.test(url.pathname)) {
    const r = await fetch(href, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (r && r.url) href = r.url;
  }
  const id = ID_RE.map((re) => (href.match(re) || [])[1]).find(Boolean);
  const list = await fbPosts(true);
  const found = list.find((p) => (id && p.ids.flatMap(variants).includes(id)) || (p.url && href.split('?')[0].replace(/\/$/, '') === p.url.split('?')[0].replace(/\/$/, '')));
  if (found) return found;
  if (!id || !/^\d+$/.test(id)) throw new Error('No encontré esa publicación en tu página. Elígela de la lista.');
  const v = await m.graphGet(id, { fields: 'id,description,created_time,permalink_url,picture,from' }).catch(() => null);
  if (v && v.from && String(v.from.id) === String(cfg.pageId)) {
    const p = { kind: 'fb', type: 'reel', ids: [v.id, `${cfg.pageId}_${v.id}`], title: clip(v.description) || 'Video', created: Date.parse(v.created_time) || 0, thumb: v.picture || '', url: href, key: 'fb:' + v.id };
    known.set(p.key, p);
    return p;
  }
  const p2 = await m.graphGet(`${cfg.pageId}_${id}`, { fields: 'id,message,created_time,permalink_url,full_picture' }).catch(() => null);
  if (p2 && p2.id) {
    const p = { kind: 'fb', type: 'post', ids: [p2.id], title: clip(p2.message) || 'Publicación', created: Date.parse(p2.created_time) || 0, thumb: p2.full_picture || '', url: p2.permalink_url || href, key: 'fb:' + p2.id };
    known.set(p.key, p);
    return p;
  }
  throw new Error('No encontré esa publicación en tu página. Elígela de la lista.');
}

const card = (p) => ({ key: p.key, kind: p.kind, type: p.type, title: p.title, thumb: p.thumb, url: p.url, created: p.created || 0, live: !!p.live, sim: !!p.sim });
const pub = (t) => ({ kind: t.kind, place: t.place || null, type: t.type, title: t.title, thumb: t.thumb, url: t.url, key: keyOf(t) });
const pubs = (live) => targets(live).map(pub);

module.exports = { conflict, route, direct, link, card, SIM, targets, accepts, list, byKey, resolve, pubs, fbPosts };
