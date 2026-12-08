const crypto = require('crypto');
const { db, now, audit } = require('../db');
const cfg = require('../config').meta;
const clients = require('../clients');

const enabled = () => !!cfg.pageToken;
const endpoint = (path) => `${cfg.graph}/${path}?access_token=${encodeURIComponent(cfg.pageToken)}`;

async function call(path, body) {
  const res = await fetch(endpoint(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json.error && json.error.message) || 'HTTP ' + res.status);
  return json;
}

async function graphGet(path, params = {}) {
  const qs = new URLSearchParams({ ...params, access_token: cfg.pageToken });
  const res = await fetch(`${cfg.graph}/${path}?${qs}`, { signal: AbortSignal.timeout(15000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json.error && json.error.message) || 'HTTP ' + res.status);
  return json;
}

const commentKey = (id) => String(id || '').split('_').pop();
function firstSeen(commentId) {
  if (!commentId) return true;
  return db.prepare('INSERT OR IGNORE INTO seen_comments(id, seen_at) VALUES(?,?)').run(commentKey(commentId), now()).changes === 1;
}

function toMessages(msg) {
  const quick = [...(msg.buttons || []), ...(msg.quick || [])].slice(0, 13).map((q) => ({ content_type: 'text', title: q.title.slice(0, 20), payload: q.payload }));
  const m = { text: msg.text.slice(0, 2000) };
  if (quick.length) m.quick_replies = quick;
  return [m];
}

async function send(psid, msg) {
  if (!enabled() || String(psid).startsWith('fbu:')) return;
  for (const m of toMessages(msg)) await call('me/messages', { recipient: { id: psid }, messaging_type: 'RESPONSE', message: m });
}

async function privateReply(commentId, msg) {
  const [first, ...rest] = toMessages(msg);
  const r = await call('me/messages', { recipient: { comment_id: commentId }, message: first });
  for (const m of rest) if (r.recipient_id) await call('me/messages', { recipient: { id: r.recipient_id }, messaging_type: 'RESPONSE', message: m });
  return r;
}

function linkPsid(placeholder, psid) {
  const existing = clients.byExt('messenger', psid);
  if (!existing) {
    db.prepare('UPDATE clients SET ext_id=? WHERE id=?').run(psid, placeholder.id);
    console.log('meta: comentario ligado a su conversación de Messenger');
    return clients.get(placeholder.id);
  }
  if (existing.id === placeholder.id) return existing;
  db.transaction(() => {
    db.prepare('UPDATE orders SET client_id=? WHERE client_id=?').run(existing.id, placeholder.id);
    db.prepare('UPDATE waitlist SET client_id=? WHERE client_id=?').run(existing.id, placeholder.id);
    db.prepare('UPDATE audit SET client_id=? WHERE client_id=?').run(existing.id, placeholder.id);
    db.prepare('UPDATE sim_messages SET client_id=? WHERE client_id=?').run(existing.id, placeholder.id);
    const fbu = placeholder.fb_user_id;
    db.prepare('UPDATE clients SET fb_user_id=NULL WHERE id=?').run(placeholder.id);
    db.prepare('UPDATE clients SET fb_user_id=COALESCE(fb_user_id,?), name=COALESCE(name,?) WHERE id=?').run(fbu, placeholder.name, existing.id);
    db.prepare('DELETE FROM clients WHERE id=?').run(placeholder.id);
  })();
  require('../orders').consolidate(existing.id);
  console.log('meta: comentario unido al cliente que ya escribía por Messenger');
  return clients.get(existing.id);
}

function verifySignature(req) {
  if (!cfg.appSecret) return false;
  const sig = req.get('x-hub-signature-256') || '';
  const expected = 'sha256=' + crypto.createHmac('sha256', cfg.appSecret).update(req.rawBody || '').digest('hex');
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

const nameTried = new Map();
async function profileName(psid) {
  const known = clients.byExt('messenger', psid);
  if (known && known.name) return null;
  if (Date.now() - (nameTried.get(psid) || 0) < 3600000) return null;
  nameTried.set(psid, Date.now());
  try {
    const p = await graphGet(psid, { fields: 'first_name,last_name' });
    return [p.first_name, p.last_name].filter(Boolean).join(' ').slice(0, 60) || null;
  } catch (e) {
    logOnce('perfil', 'meta: no se pudo leer el nombre del perfil: ' + e.message);
    return null;
  }
}

async function handleEvent(ev) {
  const bot = require('../bot');
  if (ev.message && ev.message.is_echo) {
    if (cfg.appId && ev.message.app_id && String(ev.message.app_id) !== String(cfg.appId)) {
      const c = clients.byExt('messenger', ev.recipient.id);
      if (c) db.prepare('UPDATE clients SET bot_paused_until=? WHERE id=?').run(now() + 30 * 60000, c.id);
    }
    return;
  }
  const psid = ev.sender && ev.sender.id;
  if (!psid) return;
  const client = clients.upsert('messenger', psid, await profileName(psid));
  const kind = ev.postback ? 'botón ' + ev.postback.payload : ev.message && ev.message.quick_reply ? 'respuesta rápida ' + ev.message.quick_reply.payload : ev.message && ev.message.text ? 'texto' : 'otro';
  console.log(`meta: evento de Messenger (${kind}) del cliente ${client.id}`);
  let reply = null;
  if (ev.postback) reply = await bot.handlePostback(client, ev.postback.payload);
  else if (ev.message && ev.message.quick_reply) reply = await bot.handlePostback(client, ev.message.quick_reply.payload);
  else if (ev.message && ev.message.text) reply = await bot.handleMessage(client, ev.message.text);
  if (!reply) return console.log('meta: el bot no tiene respuesta para este evento');
  await send(psid, reply);
  console.log('meta: respuesta enviada por Messenger');
}

async function handleComment(v, source = 'webhook') {
  if (!v || v.item !== 'comment' || v.verb !== 'add') return;
  if (!firstSeen(v.comment_id)) return;
  if (!v.from) return console.warn('meta: comentario sin autor (from); falta permiso para leer al usuario');
  if (String(v.from.id) === String(cfg.pageId)) return console.log('meta: comentario de la propia página, ignorado');
  console.log(source === 'live' ? 'meta: comentario recibido (live)' : 'meta: comentario recibido');
  const bot = require('../bot');
  let client = db.prepare("SELECT * FROM clients WHERE channel='messenger' AND fb_user_id=?").get(String(v.from.id));
  if (!client) {
    client = clients.upsert('messenger', 'fbu:' + v.from.id, v.from.name);
    db.prepare('UPDATE clients SET fb_user_id=? WHERE id=?').run(String(v.from.id), client.id);
    client = clients.get(client.id);
  }
  const ids = [v.post_id, v.video_id, v.live_id, v.post && v.post.id].filter(Boolean);
  const reply = await bot.handleComment(client, v.message || '', { ids });
  if (!reply) return;
  const r = await privateReply(v.comment_id, reply).catch((e) => { console.error('meta: respuesta privada falló:', e.message); throw e; });
  console.log('meta: respuesta privada enviada', r.recipient_id ? '(con destinatario)' : '(sin destinatario: no se pudo ligar a Messenger)');
  if (r.recipient_id && client.ext_id.startsWith('fbu:')) linkPsid(client, r.recipient_id);
}

function fail(e) {
  console.error('meta: error al atender el evento:', e.message);
  audit('error_messenger', { detail: e.message });
}

async function webhook(req, res) {
  if (!verifySignature(req)) {
    console.warn(cfg.appSecret ? 'meta webhook: firma inválida, revisa META_APP_SECRET' : 'meta webhook: falta META_APP_SECRET');
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  const body = req.body || {};
  console.log('meta webhook:', body.object, (body.entry || []).map((e) => (e.changes || []).map((c) => c.field + ':' + ((c.value && c.value.item) || '')).concat((e.messaging || []).map(() => 'messaging')).join(',')).join(' | '));
  if (body.object !== 'page') return;
  for (const entry of body.entry || []) {
    for (const ev of entry.messaging || []) await handleEvent(ev).catch(fail);
    for (const ch of entry.changes || []) if (ch.field === 'feed') await handleComment(ch.value).catch(fail);
  }
}

function verify(req, res) {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === cfg.verifyToken) return res.send(req.query['hub.challenge']);
  res.sendStatus(403);
}

const lastError = {};
function logOnce(key, msg) {
  if (lastError[key] === msg) return;
  lastError[key] = msg;
  console.warn(msg);
}

const videoState = new Map();
let lastLiveCheck = 0;
let liveIds = [];
let polling = false;

async function pollLiveComments() {
  if (polling || !enabled() || !cfg.pageId || !require('../lives').active()) return;
  polling = true;
  try {
    if (Date.now() - lastLiveCheck > 20000) {
      lastLiveCheck = Date.now();
      const r = await graphGet(`${cfg.pageId}/live_videos`, { broadcast_status: '["LIVE"]', fields: 'id,status,title,description,permalink_url,video{id,picture}' });
      const now_ = (r.data || []).map((v) => v.id);
      for (const v of r.data || []) {
        if (!liveIds.includes(v.id)) console.log('meta: transmisión en vivo detectada; leyendo sus comentarios');
        const t = { kind: 'fb', type: 'live', key: 'fb:' + v.id, ids: [v.id, v.video && v.video.id].filter(Boolean), title: String(v.title || v.description || 'Live').slice(0, 140), thumb: (v.video && v.video.picture) || '', url: v.permalink_url ? 'https://www.facebook.com' + v.permalink_url.replace(/^https?:\/\/[^/]+/, '') : '' };
        if (require('../places').bindNextLive(require('../places').waitingLive(), t)) console.log('meta: la venta se ligó a este live');
      }
      liveIds = now_;
      lastError.live = null;
    }
    for (const id of liveIds) {
      const r = await graphGet(`${id}/comments`, { order: 'reverse_chronological', filter: 'stream', fields: 'id,message,from{id,name},created_time', limit: '50' });
      const first = !videoState.has(id);
      videoState.set(id, Date.now());
      for (const c of (r.data || []).reverse()) {
        const age = Date.now() - Date.parse(c.created_time || 0);
        if (first && age > 120000) { firstSeen(c.id); continue; }
        await handleComment({ item: 'comment', verb: 'add', comment_id: c.id, message: c.message, from: c.from, live_id: id }, 'live').catch(fail);
      }
    }
  } catch (e) {
    logOnce('live', 'meta: no se pudieron leer los comentarios del live: ' + e.message);
  } finally {
    polling = false;
  }
}

function startLivePoller() {
  if (!enabled()) return;
  setInterval(pollLiveComments, 4000);
  setInterval(() => db.prepare('DELETE FROM seen_comments WHERE seen_at < ?').run(now() - 3 * 86400000), 3600000);
}

async function setupProfile() {
  if (!enabled()) return;
  await call('me/subscribed_apps', { subscribed_fields: 'messages,messaging_postbacks,feed' })
    .then(() => console.log('messenger: página suscrita a messages, messaging_postbacks y feed'))
    .catch((e) => console.error('messenger subscribed_apps:', e.message));
  await call('me/messenger_profile', {
    get_started: { payload: 'START' },
    persistent_menu: [{ locale: 'default', composer_input_disabled: false, call_to_actions: [
      { type: 'postback', title: 'Mi pedido', payload: 'RESUMEN' },
      { type: 'postback', title: 'Pagar', payload: 'PAGAR' },
    ] }],
  }).catch((e) => console.error('messenger profile:', e.message));
}

module.exports = { send, privateReply, webhook, verify, setupProfile, startLivePoller, enabled, toMessages, graphGet };
