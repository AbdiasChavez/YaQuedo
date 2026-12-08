const $ = (s) => document.querySelector(s);
const S = sessionStorage;
let mock = true;
let saleOpen = false;
let myName = '';
let started = false;
let local = null;

const qs = new URLSearchParams(location.search);
if (qs.get('code')) S.yqCode = qs.get('code');
$('#code').value = S.yqCode || '';
let pick = qs.get('modo') === 'jurado' || qs.get('code') || S.yqToken ? 'jurado' : 'general';

const HINT = {
  general: 'Cualquiera puede probarlo. El cobro CoDi se simula con un banco de prueba.',
  jurado: 'Con clave. El cobro CoDi llega de verdad a la app de tu banco por $0.01.',
};
const GATE = {
  general: 'Comenta, aparta y paga como lo haría un cliente. El pago se hace en un banco simulado, sin dinero real.',
  jurado: 'Demo privada para el jurado: mismo flujo, pero tu cobro CoDi llega de verdad a la app de tu banco por $0.01. Los demás clientes y sus pagos son simulados para dar ambiente. Necesitas la clave que viene en las instrucciones de la entrega.',
};
function setPick(m) {
  pick = m;
  document.querySelectorAll('#modeseg button').forEach((b) => b.setAttribute('aria-checked', b.dataset.mode === m ? 'true' : 'false'));
  $('#modehint').textContent = HINT[m];
  $('#gatetext').textContent = GATE[m];
  $('#codebox').classList.toggle('hide', m !== 'jurado');
  $('#jurychecks').classList.toggle('hide', m !== 'jurado');
  $('#gennote').classList.toggle('hide', m === 'jurado');
}
document.querySelectorAll('#modeseg button').forEach((b) => b.addEventListener('click', () => {
  const m = b.dataset.mode;
  const inside = (S.yqToken && m !== 'jurado') || (local && m !== 'general');
  if (inside) {
    if (!confirm(m === 'jurado' ? '¿Cambiar al modo jurado? Saldrás de tu sesión actual del simulador.' : '¿Cambiar al modo general? Saldrás de tu sesión actual del simulador.')) return;
    S.removeItem('yqToken');
    location.href = '/simulador' + (m === 'jurado' ? '?modo=jurado' : '');
    return;
  }
  setPick(m);
}));
setPick(pick);

const headers = () => ({ 'Content-Type': 'application/json', 'x-demo-code': S.yqCode || '', 'x-sim-token': S.yqToken || '' });
async function api(path, body) {
  const r = await fetch('/api/sim/' + path, body ? { method: 'POST', headers: headers(), body: JSON.stringify(body) } : { headers: headers() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Error'), { status: r.status });
  return j;
}

const joinNonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
let joining = false;
$('#enter').onclick = async () => {
  if (joining || started) return;
  const persona = (document.querySelector('input[name=persona]:checked') || {}).value || 'nuevo';
  const name = $('#name').value.trim();
  const btn = $('#enter');
  const busy = (on) => {
    joining = on;
    btn.disabled = on;
    btn.textContent = on ? 'Entrando…' : 'Entrar';
  };
  if (pick === 'general') {
    busy(true);
    await startLocal(name, persona);
    return busy(false);
  }
  S.yqCode = $('#code').value.trim();
  if (!S.yqCode) return ($('#gerr').textContent = 'Escribe la clave del jurado');
  if (!$('#consent').checked) return ($('#gerr').textContent = 'Acepta el aviso de privacidad para continuar');
  if (!$('#phoneown').checked) return ($('#gerr').textContent = 'Confirma que el celular que darás es tuyo');
  $('#gerr').textContent = '';
  busy(true);
  const slow = setTimeout(() => ($('#gerr').textContent = 'El servidor está despertando, puede tardar hasta un minuto. No cierres la página.'), 4000);
  try {
    const r = await api('join', { name, persona, consent: true, phoneOwn: true, mode: 'jurado', nonce: joinNonce });
    S.yqToken = r.token;
    $('#gerr').textContent = '';
    await start();
  } catch (e) {
    $('#gerr').textContent = e.status === 401 ? 'Clave incorrecta' : e.status === 429 ? 'Demasiados intentos, espera un momento' : e.message;
  } finally {
    clearTimeout(slow);
    busy(false);
  }
};

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const PLACES = {
  live: { title: 'Transmisión en vivo', ph: 'Comenta en el live…' },
  reel: { title: 'Reel', ph: 'Comenta en el reel…' },
  post: { title: 'Publicación', ph: 'Escribe un comentario…' },
};
const VIEWS = { live: '#vLive', reel: '#vReel', post: '#vPost' };
let place = S.yqPlace && PLACES[S.yqPlace] ? S.yqPlace : 'live';
let lastState = null;
const cms = [];
function applyPlace() {
  document.querySelectorAll('#placeseg button').forEach((b) => b.setAttribute('aria-checked', b.dataset.place === place ? 'true' : 'false'));
  $('#fb').dataset.place = place;
  for (const [k, sel] of Object.entries(VIEWS)) $(sel).classList.toggle('hide', k !== place);
  cms.length = 0;
  renderComments();
  if (lastState) paintStatus(lastState);
}
let nudgeT = null;
function stopNudge() {
  clearTimeout(nudgeT);
  $('#placeseg').classList.remove('nudge');
  $('#pnudge').classList.add('hide');
}
if (S.yqSwitched) stopNudge();
else nudgeT = setTimeout(() => { $('#placeseg').classList.add('nudge'); $('#pnudge').classList.remove('hide'); }, 6000);
document.querySelectorAll('#placeseg button').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.place !== place) { S.yqSwitched = '1'; stopNudge(); }
  place = b.dataset.place;
  S.yqPlace = place;
  applyPlace();
}));
const PLACE_NAME = { live: 'el live', reel: 'el reel', post: 'la publicación' };
const viewOf = (s, pl) => (s.byPlace ? s.byPlace[pl] : null);
function paintStatus(s) {
  const P = PLACES[place];
  const v = viewOf(s, place);
  const anyOpen = !!s.anyOpen;
  const on = !!(v && v.live.status === 'live');
  const split = ['live', 'reel', 'post'].some((pl) => !viewOf(s, pl));
  const ids = ['live', 'reel', 'post'].map((pl) => { const x = viewOf(s, pl); return x ? x.live.id : 0; });
  const same = ids[0] && ids.every((x) => x === ids[0]);
  $('#ptl').innerHTML = same ? 'La venta está en <b>3 publicaciones</b>. Comenta en cualquiera:' : 'Tu tienda tiene <b>3 publicaciones</b>. Elige dónde comentar:';
  document.querySelectorAll('#placeseg button').forEach((b) => {
    const has = !!viewOf(s, b.dataset.place);
    b.classList.toggle('sale', anyOpen && split && has);
    b.classList.toggle('nosale', anyOpen && split && !has);
  });
  const shown = v || (anyOpen ? null : { live: s.live, items: s.items });
  const l = shown && shown.live;
  const st = l ? l.status : 'none';
  $('#lbadgetxt').textContent = anyOpen ? 'EN VIVO' : st === 'closed' ? 'TERMINÓ' : st === 'draft' ? 'PRÓXIMAMENTE' : 'SIN LIVE';
  $('#lbadge').classList.toggle('off', !anyOpen);
  $('#ltitle').textContent = l || anyOpen ? P.title : 'Sin venta abierta';
  $('#pinned').textContent = on ? l.pinned.split('\n\n')[0].replace(/^\S*\s*Para pedir/, 'Para pedir').split('\n').filter((x) => !/^Te respondemos/.test(x)).join('\n') : '';
  $('#pinwrap').classList.toggle('hide', !on);
  $('#board').classList.toggle('hide', !on);
  $('#ended').classList.toggle('hide', on);
  const rows = itemRows(on ? v.items : []);
  $('#items').innerHTML = rows;
  $('#ritems').innerHTML = rows;
  $('#pitems').innerHTML = rows;
  $('#ctext').disabled = !anyOpen;
  $('#cform button').disabled = !anyOpen;
  $('#ctext').placeholder = anyOpen ? P.ph : 'Los pedidos se abren cuando la tienda abre una venta';
  const where = ['live', 'reel', 'post'].filter((pl) => viewOf(s, pl));
  const away = where.length ? `La venta de hoy está en ${where.map((pl) => PLACE_NAME[pl]).join(' y ')}. Aquí el bot no toma pedidos; cambia de pestaña para pedir.`
    : s.fbOpen ? 'La venta de hoy está en una publicación de Facebook de la tienda. Aquí el bot no toma pedidos.'
    : 'La tienda todavía no enlaza su venta a ninguna publicación. Aquí el bot no toma pedidos.';
  const what = place === 'live' ? 'El live terminó' : 'La venta cerró';
  const msg = anyOpen && !on ? away : st === 'closed' ? `${what} a las ${l.closedAt}. Ya no se apartan piezas por comentarios. Si tienes apartados, págalos desde Messenger antes de la hora que indica tu resumen.`
    : st === 'draft' ? 'La venta aún no empieza. El bot solo toma pedidos mientras la tienda tiene una venta abierta.'
    : 'No hay ninguna venta abierta por ahora. El bot solo toma pedidos mientras la tienda tiene una venta abierta.';
  $('#ended').textContent = msg;
  for (const id of ['#ended2', '#ended3']) {
    $(id).textContent = msg;
    $(id).classList.toggle('hide', on);
  }
}
function itemRows(items) {
  return items.map((i) => {
    const out = i.available <= 0;
    const tag = out ? 'agotado' : 'quedan ' + i.available;
    const mine = i.mine ? `<span class="tg mine">tienes ${i.mine}</span>` : '';
    const wait = i.waiting ? `<span class="tg wait">en espera ${i.waiting}</span>` : '';
    return `<span class="row-i ${out && !i.mine ? 'out' : ''}"><b>#${i.code}</b><span class="nm">${esc(i.name)} · $${i.price}</span><span class="tgs">${mine}${wait}<span class="tg ${i.available === 1 ? 'last' : ''}${out ? ' none' : ''}">${tag}</span></span></span>`;
  }).join('');
}

async function loadState() {
  const s = local ? local.state() : await api('state');
  mock = s.mock;
  myName = s.me.name;
  $('#me').textContent = `${s.me.name} · cliente ${s.me.level}`;
  lastState = s;
  saleOpen = !!s.anyOpen;
  paintStatus(s);
  const jur = s.me.mode === 'jurado';
  document.querySelector('.pcard[data-view="vendedor"] small').textContent = jur ? 'El panel real del servidor, aquí mismo y con tu clave' : 'Mira apartados, pagos, clientes y reglas';
  setPick(s.me.mode);
  $('#modehint').textContent = jur ? 'Estás en modo jurado.' : 'Estás en modo general.';
  $('#modenote').textContent = (!jur
    ? 'SOLO DEMO · Modo general: todo ocurre en tu navegador y nada se guarda. El cobro CoDi se simula con una tarjeta de “banco simulado”, por el monto real del pedido y sin dinero real. En la implementación real, el cobro llega como notificación a la app del banco del cliente.'
    : 'SOLO DEMO · Modo jurado: los demás clientes, sus pedidos y sus pagos son simulados; son registros ficticios y en el panel aparecen como SIMULADO. Solo lo que tú hagas es real: tu pedido queda registrado y, al pagar, te llega un cobro CoDi de $0.01 a la app de tu banco, que se deposita en la cuenta de pruebas de pey. En la implementación real se cobra el monto del pedido y el dinero va a la cuenta del vendedor.') + ' Los demás comentaristas y las reacciones son simulados para recrear el movimiento de una venta real: algunos solo platican y otros hacen pedidos con QUIERO #código.';
}

let guideAt = 1;
function setGuide(n) {
  if (n < guideAt) return;
  guideAt = n;
  document.querySelectorAll('#guide li').forEach((li) => {
    const g = +li.dataset.g;
    li.classList.toggle('done', g < n);
    li.classList.toggle('on', g === n);
  });
}

let lastQuick = [];
function render(m) {
  const chat = $('#chat');
  if (m.fromComment) chat.insertAdjacentHTML('beforeend', `<div class="from">Respuesta privada a tu comentario “${esc(m.fromComment)}”</div>`);
  const btns = (m.buttons || []).map((b) => `<button data-p="${esc(b.payload)}" data-t="${esc(b.title)}">${esc(b.title)}</button>`).join('');
  const paid = m.dir === 'bot' && (m.paid || /¡Ya quedó!/.test(m.text || ''));
  if (paid) setGuide(4);
  else if (m.dir === 'bot' && m.fromComment && /apartad/i.test(m.text || '')) setGuide(2);
  const text = paid ? esc(m.text.replace(/^✅\s*/, '')) : esc(m.text);
  const body = paid ? `<span class="ck yq-burst"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0f0f10" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span>${text}${btns ? `<div class="btns">${btns}</div>` : ''}</span>` : `${text}${btns ? `<div class="btns">${btns}</div>` : ''}`;
  chat.insertAdjacentHTML('beforeend', `<div class="b ${m.dir} yq-in${paid ? ' ok' : ''}">${body}</div>`);
  if (m.bankAccept && mock) {
    chat.insertAdjacentHTML('beforeend', `<div class="bankc yq-in"><b>SOLO DEMO · banco simulado.</b> En el modo general el cobro no llega a un banco real. En el modo jurado, y en la implementación real, este paso se hace en la app del banco.<br><button class="small" data-bank="${m.bankAccept}">Simular que pagué</button></div>`);
  }
  if (m.dir === 'bot') lastQuick = m.quick || [];
  $('#quick').innerHTML = lastQuick.map((q) => `<button data-p="${esc(q.payload)}" data-t="${esc(q.title)}">${esc(q.title)}</button>`).join('');
  chat.scrollTop = chat.scrollHeight;
  if (m.dir === 'bot' && started && window.innerWidth < 860 && !$('.stage').classList.contains('hide')) {
    const r = $('.msgr').getBoundingClientRect();
    if (r.top > window.innerHeight * 0.55 || r.bottom < 80) {
      $('#jumptext').textContent = String(m.text || '').replace(/\s+/g, ' ').slice(0, 90);
      const j = $('#jump');
      j.classList.add('hide');
      void j.offsetWidth;
      j.classList.remove('hide');
      clearTimeout(jumpTimer);
      jumpTimer = setTimeout(() => j.classList.add('hide'), 7000);
    }
  }
}
let jumpTimer;
$('#jump').onclick = () => {
  $('#jump').classList.add('hide');
  $('.msgr').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
window.addEventListener('scroll', () => {
  const r = $('.msgr').getBoundingClientRect();
  if (r.top < window.innerHeight * 0.45 && r.bottom > 120) $('#jump').classList.add('hide');
}, { passive: true });

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.p) {
    if (b.dataset.p === 'PAGAR') setGuide(3);
    lastQuick = [];
    $('#quick').innerHTML = '';
    if (local) local.postback(b.dataset.p, b.dataset.t);
    else await api('postback', { payload: b.dataset.p, title: b.dataset.t });
  } else if (b.dataset.bank) {
    b.disabled = true;
    try {
      if (local) local.bankAccept(+b.dataset.bank);
      else await api('bank-accept', { chargeId: +b.dataset.bank });
      b.textContent = 'Pago simulado';
    } catch (err) {
      b.textContent = err.message;
    }
  }
});

$('#cform').onsubmit = async (e) => {
  e.preventDefault();
  const t = $('#ctext').value.trim();
  if (!t) return;
  $('#ctext').value = '';
  if (local) local.comment(t, place);
  else await api('comment', { text: t, place });
};
$('#mform').onsubmit = async (e) => {
  e.preventDefault();
  const t = $('#mtext').value.trim();
  if (!t) return;
  $('#mtext').value = '';
  if (local) local.message(t);
  else await api('message', { text: t });
};

let starting = false;
async function start() {
  if (starting || started) return;
  starting = true;
  try {
    await loadState();
  } catch (e) {
    starting = false;
    S.removeItem('yqToken');
    setPick('jurado');
    $('#gate').classList.remove('hide');
    $('#app').classList.add('hide');
    return;
  }
  $('#gate').classList.add('hide');
  $('#app').classList.remove('hide');
  $('#viewseg').classList.remove('hide');
  $('#chat').innerHTML = '';
  (await api('messages')).forEach(render);
  started = true;
  starting = false;
  applyPlace();
  startAmbient();
  reelSubs();
  const es = new EventSource(`/api/sim/stream?code=${encodeURIComponent(S.yqCode)}&token=${encodeURIComponent(S.yqToken)}`);
  es.addEventListener('sim', (ev) => render(JSON.parse(ev.data)));
  es.addEventListener('live', () => loadState());
  es.addEventListener('comments', (ev) => addComment(JSON.parse(ev.data)));
}

const AMB_NAMES = ['Lupita', 'Rosa', 'Beto', 'Dani', 'Sofi', 'Toño', 'Isa', 'Paty', 'Juan', 'Fer', 'Male', 'Chuy', 'Nayeli', 'Memo', 'Karla', 'Rubí'];
const AMB = {
  live: ['¡qué bonito todo! 😍', '¿de qué talla es la blusa?', 'saludos desde Juchitán 👋', '¿hacen envíos a CDMX?', '¿tienen en otro color?', 'me encantó el vestido', 'llegué tarde, ¿qué me perdí?', 'precioso el bordado ✨', '¿la bolsa es grande?', 'ya compartí el live 🙌', 'buenas noches a todas', '¿el rebozo es de algodón?', 'qué colores tan bonitos', '¿cuánto tarda el envío?'],
  reel: ['¿sigue disponible?', 'qué bonito 😍', '¿cuánto el envío?', 'me encanta 🔥', '¿hacen entregas en Ixtepec?', 'guardado para después', '¿tienen talla grande?', 'ese vestido está hermoso', '¿la tela es fresca?', 'lo quiero para una boda'],
  post: ['¿sigue disponible?', '¿cuánto el envío a Salina Cruz?', 'precioso 😍', 'lo comparto con mi hermana', '¿la bolsa trae forro?', '¿tienen más colores?', 'qué lindos aretes', '¿son de plata?', 'me encanta la bolsa', '¿entregan en Tehuantepec?'],
};
const REACT = ['❤️', '👍', '😍', '🔥', '👏'];
const bags = {};
function draw(key, list) {
  if (!bags[key] || !bags[key].length) {
    const last = bags[key + ':last'];
    bags[key] = [...list].sort(() => Math.random() - 0.5);
    if (bags[key][0] === last && bags[key].length > 1) bags[key].push(bags[key].shift());
  }
  const v = bags[key].shift();
  bags[key + ':last'] = v;
  return v;
}
let ambTimer;
function reaction() {
  const box = $('#reacts');
  if (!box || place !== 'live') return;
  const e = document.createElement('span');
  e.textContent = REACT[Math.floor(Math.random() * REACT.length)];
  e.style.right = Math.floor(Math.random() * 30) + 'px';
  e.style.setProperty('--dx', (Math.random() * -40 - 5).toFixed(0) + 'px');
  box.appendChild(e);
  setTimeout(() => e.remove(), 2700);
}
function ambientTick() {
  if (!started || !saleOpen || document.hidden || $('.stage').classList.contains('hide')) return;
  const r = Math.random();
  if (r < 0.35 && place === 'live') {
    for (let i = 0, n = 1 + Math.floor(Math.random() * 4); i < n; i++) setTimeout(reaction, i * (150 + Math.random() * 300));
  } else {
    addComment({ name: draw('n', AMB_NAMES), text: draw(place, AMB[place]), amb: true });
    if (place === 'live' && Math.random() < 0.5) setTimeout(reaction, 300 + Math.random() * 900);
    if (Math.random() < 0.2) setTimeout(() => addComment({ name: draw('n', AMB_NAMES), text: draw(place, AMB[place]), amb: true }), 700 + Math.random() * 1500);
  }
}
function startAmbient() {
  clearTimeout(ambTimer);
  const next = () => {
    ambTimer = setTimeout(() => {
      ambientTick();
      next();
    }, 1600 + Math.random() * Math.random() * 9000);
  };
  next();
}

function addComment(c) {
  if (c.place && c.place !== place) return;
  cms.push({ ...c, me: c.name === myName && !c.amb });
  if (cms.length > 30) cms.shift();
  if (place !== 'live') {
    const el = place === 'reel' ? $('#rcount') : $('#pcount');
    el.textContent = String(+el.textContent + 1);
  }
  renderComments(true);
}
function renderComments(fresh) {
  const ini = (n) => esc((n || '?')[0].toUpperCase());
  const col = (n) => ['#64748b', '#0e7490', '#9d174d', '#b45309', '#4d7c0f', '#6d28d9', '#be123c'][[...String(n)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 7];
  if (place === 'live') {
    $('#comments').innerHTML = cms.slice(-4).map((c, i, arr) => `<p class="cm${fresh && i === arr.length - 1 ? ' yq-in' : ''}${c.me ? ' me' : ''}"><span class="ini">${ini(c.name)}</span><b>${esc(c.name)}</b> ${esc(c.text)}</p>`).join('');
    return;
  }
  const box = place === 'reel' ? $('#rcomments') : $('#pcomments');
  box.innerHTML = cms.slice(-12).map((c, i, arr) => `<div class="fbcm${c.me ? ' me' : ''}${fresh && i === arr.length - 1 ? ' yq-in' : ''}"><span class="ini" style="${c.me ? '' : 'background:' + col(c.name)}">${ini(c.name)}</span><span><span class="bb"><b>${esc(c.name)}</b>${esc(c.text)}</span><span class="meta">Me gusta · Responder · ahora</span></span></div>`).join('');
  box.scrollTop = box.scrollHeight;
}

let subT;
function reelSubs() {
  const subs = ['Vestido floral #2 · $380', 'Bordado a mano ✨', 'Comenta QUIERO #2', 'Bolsa tejida #3 · $320', 'Envíos a todo el Istmo'];
  let k = 0;
  clearInterval(subT);
  const show = () => {
    const el = $('#rsub');
    el.style.opacity = 0;
    setTimeout(() => { el.textContent = subs[k++ % subs.length]; el.style.opacity = 1; }, 450);
  };
  show();
  subT = setInterval(show, 3000);
}

async function startLocal(name, persona) {
  local = window.YQLocal({ onMsg: render, onLive: () => loadState(), onComment: addComment, onSeller: () => panelSubs.forEach((fn) => fn()) });
  $('#gate').classList.add('hide');
  $('#app').classList.remove('hide');
  $('#viewseg').classList.remove('hide');
  $('#chat').innerHTML = '';
  await local.join(name, persona);
  started = true;
  applyPlace();
  startAmbient();
  reelSubs();
}

let view = 'cliente';
const panelSubs = [];
window.yqPanelApi = (method, path, body) => (local ? local.panelApi(method, path, body) : Promise.reject(new Error('Sin simulador')));
window.yqPanelSubscribe = (fn) => panelSubs.push(fn);
async function setView(v) {
  if (v === 'vendedor') {
    const f = $('#pframe');
    if (!f.src) {
      if (!local) {
        const r = await fetch('/api/panel/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: S.yqCode || '' }) }).catch(() => null);
        if (!r || !r.ok) {
          alert('No se pudo abrir el panel. Recarga la página e inténtalo de nuevo.');
          return;
        }
      }
      $('#snote').innerHTML = local
        ? '<span class="demo">SOLO DEMO</span> Es el mismo panel que usaría la tienda, pero funciona solo en tu navegador: lo que hagas aquí no afecta a la tienda real ni se guarda. Los demás clientes son ficticios.'
        : '<span class="demo">SOLO DEMO</span> Este es el panel real del servidor, el mismo que usaría la tienda. Ves los registros de todos los que prueban el modo jurado; los marcados SIMULADO son ficticios.';
      f.addEventListener('load', () => {
        const doc = f.contentDocument;
        if (!doc) return;
        const fit = () => (f.style.height = Math.ceil(doc.body.getBoundingClientRect().height) + 4 + 'px');
        new ResizeObserver(fit).observe(doc.body);
        fit();
      });
      f.src = local ? '/panel?embed=1&local=1' : '/panel?embed=1';
    }
  }
  view = v;
  document.querySelectorAll('#viewseg button').forEach((b) => b.setAttribute('aria-checked', b.dataset.view === v ? 'true' : 'false'));
  $('.stage').classList.toggle('hide', v === 'vendedor');
  $('#seller').classList.toggle('hide', v !== 'vendedor');
  $('#guide').classList.toggle('hide', v === 'vendedor');
}
document.querySelectorAll('#viewseg button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

if (S.yqToken) start();
