const { db, audit } = require('./db');
const cfg = require('./config').meta;

const SIM = [
  { key: 'sim:live', kind: 'sim', place: 'live', type: 'live', title: 'Live de la tienda en el simulador', thumb: '/live-escena.svg', url: '/simulador', sim: true },
  { key: 'sim:reel', kind: 'sim', place: 'reel', type: 'reel', title: 'Reel de la tienda en el simulador', thumb: '/reel-escena.svg', url: '/simulador', sim: true },
  { key: 'sim:post', kind: 'sim', place: 'post', type: 'post', title: 'Publicación de la tienda en el simulador', thumb: '/post-foto.svg', url: '/simulador', sim: true },
];
const SCOPES = ['page', 'post', 'next_live'];

const variants = (id) => {
  const s = String(id || '');
  return s ? [s, s.split('_').pop()] : [];
};

function target(live) {
  if (!live || !live.target) return null;
  try {
    return JSON.parse(live.target);
  } catch {
    return null;
  }
}

function scopeOf(live) {
  return (live && live.scope) || 'page';
}

function accepts(live, src = {}) {
  if (scopeOf(live) === 'page') return true;
  const t = target(live);
  if (!t) return false;
  if (src.place) return t.kind === 'sim' && t.place === src.place;
  if (t.kind !== 'fb') return false;
  const mine = (t.ids || []).flatMap(variants);
  return (src.ids || []).flatMap(variants).some((x) => mine.includes(x));
}

function describe(scope, t) {
  if (scope === 'page') return 'toda la página';
  if (scope === 'next_live' && !t) return 'el próximo live';
  return t ? `${t.type === 'live' ? 'el live' : t.type === 'reel' ? 'el reel' : 'la publicación'} "${String(t.title).slice(0, 50)}"` : 'una publicación';
}

const spot = (scope, t) => (scope === 'page' ? 'page' : t ? (t.key || (t.ids && 'fb:' + t.ids[0]) || t.place) : scope === 'next_live' ? 'next_live' : null);
const SPOT_MSG = { page: 'Ya hay otra venta abierta en toda tu página.', next_live: 'Ya hay otra venta esperando tu próximo live.' };

// Una venta abierta por lugar: no puede haber dos en toda la página, dos esperando el próximo live ni dos en la misma publicación.
function conflict(live, scope = scopeOf(live), t = target(live)) {
  const me = spot(scope, t);
  if (!me) return null;
  const other = db.prepare("SELECT * FROM lives WHERE status='live' AND id!=?").all(live.id).find((o) => spot(scopeOf(o), target(o)) === me);
  return other ? SPOT_MSG[me] || `Esa publicación ya tiene una venta abierta: "${other.title}". Ciérrala o muévela antes.` : null;
}

// La venta que atiende un comentario: primero la ligada a ese lugar, luego la de toda la página.
function route(src = {}) {
  const open = require('./lives').openAll();
  return open.find((l) => scopeOf(l) !== 'page' && accepts(l, src)) || open.find((l) => scopeOf(l) === 'page') || null;
}

// Para mensajes directos sin publicación: la venta de toda la página, o la única abierta.
function direct() {
  const open = require('./lives').openAll();
  return open.find((l) => scopeOf(l) === 'page') || (open.length === 1 ? open[0] : null);
}

function waitingLive() {
  return require('./lives').openAll().find((l) => scopeOf(l) === 'next_live' && !target(l)) || null;
}

function setScope(liveId, scope, t) {
  if (!SCOPES.includes(scope)) throw new Error('Opción no válida');
  if (scope === 'post' && !t) throw new Error('Elige una publicación');
  const live = require('./lives').get(liveId);
  if (live && live.status === 'live') {
    const clash = conflict(live, scope, t);
    if (clash) throw new Error(clash);
  }
  db.prepare('UPDATE lives SET scope=?, target=? WHERE id=?').run(scope, t ? JSON.stringify(t) : null, liveId);
  audit('venta_lugar', { live_id: liveId, detail: `La venta aplica en ${describe(scope, t)}` });
  require('./lives').emit();
}

function bindNextLive(live, t) {
  if (!live || scopeOf(live) !== 'next_live' || target(live)) return false;
  db.prepare('UPDATE lives SET target=? WHERE id=?').run(JSON.stringify(t), live.id);
  audit('venta_lugar', { live_id: live.id, detail: `La venta se ligó al live que empezó: ${describe('post', t)}` });
  require('./lives').emit();
  return true;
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
const pub = (t) => (t ? { kind: t.kind, place: t.place || null, type: t.type, title: t.title, thumb: t.thumb, url: t.url, key: t.key } : null);

module.exports = { conflict, route, direct, waitingLive, card, SIM, SCOPES, target, scopeOf, accepts, setScope, bindNextLive, list, byKey, resolve, pub, fbPosts };
