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

$('#enter').onclick = async () => {
  const persona = (document.querySelector('input[name=persona]:checked') || {}).value || 'nuevo';
  const name = $('#name').value.trim();
  if (pick === 'general') return startLocal(name, persona);
  S.yqCode = $('#code').value.trim();
  if (!S.yqCode) return ($('#gerr').textContent = 'Escribe la clave del jurado');
  if (!$('#consent').checked) return ($('#gerr').textContent = 'Acepta el aviso de privacidad para continuar');
  if (!$('#phoneown').checked) return ($('#gerr').textContent = 'Confirma que el celular que darás es tuyo');
  try {
    const r = await api('join', { name, persona, consent: true, phoneOwn: true, mode: 'jurado' });
    S.yqToken = r.token;
    start();
  } catch (e) {
    $('#gerr').textContent = e.status === 401 ? 'Clave incorrecta' : e.status === 429 ? 'Demasiados intentos, espera un momento' : e.message;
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
document.querySelectorAll('#placeseg button').forEach((b) => b.addEventListener('click', () => {
  place = b.dataset.place;
  S.yqPlace = place;
  applyPlace();
}));
function paintStatus(s) {
  const P = PLACES[place];
  const st = s.live ? s.live.status : 'none';
  const on = st === 'live';
  $('#lbadgetxt').textContent = on ? 'EN VIVO' : st === 'closed' ? 'TERMINÓ' : st === 'draft' ? 'PRÓXIMAMENTE' : 'SIN LIVE';
  $('#lbadge').classList.toggle('off', !on);
  $('#ltitle').textContent = s.live ? P.title : 'Sin venta abierta';
  $('#ctext').placeholder = on ? P.ph : 'Los pedidos se abren cuando la tienda abre una venta';
  const what = place === 'live' ? 'El live terminó' : 'La venta cerró';
  const msg = st === 'closed' ? `${what} a las ${s.live.closedAt}. Ya no se apartan piezas por comentarios. Si tienes apartados, págalos desde Messenger antes de la hora que indica tu resumen.`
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
  const st = s.live ? s.live.status : 'none';
  const on = st === 'live';
  saleOpen = on;
  $('#pinned').textContent = s.live ? s.live.pinned.split('\n\n')[0].replace(/^\S*\s*Para pedir/, 'Para pedir').split('\n').filter((l) => !/^Te respondemos/.test(l)).join('\n') : '';
  $('#pinwrap').classList.toggle('hide', !on);
  $('#board').classList.toggle('hide', !on);
  $('#ended').classList.toggle('hide', on);
  $('#ctext').disabled = !on;
  $('#cform button').disabled = !on;
  paintStatus(s);
  const rows = itemRows(s.items);
  $('#items').innerHTML = rows;
  $('#ritems').innerHTML = rows;
  $('#pitems').innerHTML = rows;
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
  const paid = m.dir === 'bot' && /¡Ya quedó!/.test(m.text || '');
  if (paid) setGuide(4);
  else if (m.dir === 'bot' && m.fromComment && /apartad/i.test(m.text || '')) setGuide(2);
  const text = paid ? esc(m.text.replace(/^\S*\s*¡Ya quedó!/, '¡Ya quedó!')) : esc(m.text);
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
  if (local) local.comment(t);
  else await api('comment', { text: t });
};
$('#mform').onsubmit = async (e) => {
  e.preventDefault();
  const t = $('#mtext').value.trim();
  if (!t) return;
  $('#mtext').value = '';
  if (local) local.message(t);
  else await api('message', { text: t });
};

async function start() {
  try {
    await loadState();
  } catch (e) {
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
  local = window.YQLocal({ onMsg: render, onLive: () => loadState(), onComment: addComment, onSeller: () => view === 'vendedor' && renderSeller() });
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
let stab = 'live';
async function setView(v) {
  if (v === 'vendedor' && !local) {
    const f = $('#pframe');
    if (!f.src) {
      const r = await fetch('/api/panel/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: S.yqCode || '' }) }).catch(() => null);
      if (!r || !r.ok) {
        alert('No se pudo abrir el panel. Recarga la página e inténtalo de nuevo.');
        return;
      }
      f.src = '/panel?embed=1';
    }
    ['#stabs', '#sbody', '#seller > .snote:not(#jnote)'].forEach((q) => document.querySelectorAll(q).forEach((e) => e.classList.add('hide')));
    $('#jnote').classList.remove('hide');
    f.classList.remove('hide');
  }
  view = v;
  document.querySelectorAll('#viewseg button').forEach((b) => b.setAttribute('aria-checked', b.dataset.view === v ? 'true' : 'false'));
  $('.stage').classList.toggle('hide', v === 'vendedor');
  $('#seller').classList.toggle('hide', v !== 'vendedor');
  $('#guide').classList.toggle('hide', v === 'vendedor');
  if (v === 'vendedor') renderSeller();
}
document.querySelectorAll('#viewseg button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
document.querySelectorAll('#stabs button').forEach((b) => b.addEventListener('click', () => {
  stab = b.dataset.st;
  document.querySelectorAll('#stabs button').forEach((x) => x.classList.toggle('on', x === b));
  renderSeller();
}));

const LEVEL = { nuevo: 'Nuevo', frecuente: 'Frecuente', vip: 'VIP' };
const STATUS = { normal: ['Normal', 'ok'], suspect: ['Sospechoso', 'warn'], blocked: ['Bloqueado', 'bad'] };
const pill = (t, c = '') => `<span class="pill ${c}">${esc(t)}</span>`;
const lineList = (ls) => `<ul>${ls.map((l) => `<li>#${l.code} ${esc(l.name)} x${l.qty} — $${(l.qty * l.price).toFixed(2)}</li>`).join('')}</ul>`;
function renderSeller() {
  if (!local) return;
  const d = local.seller();
  $('#sc-pagados').textContent = d.paid.length || '';
  $('#sc-pendientes').textContent = d.pending.length || '';
  const who = (x) => esc(x.name) + (x.me ? ' <span class="muted">(tú)</span>' : '');
  let h = '';
  if (stab === 'live') {
    const on = d.status === 'live';
    h += `<div class="card"><div class="shead"><h3>${esc(d.title)} ${on ? pill('Abierta', 'bad') : pill('Cerrada')}</h3>${on ? '<button data-sact="close" class="danger">Cerrar venta y enviar resúmenes</button>' : '<button data-sact="reopen" class="ghost">Reabrir venta (demo)</button>'}</div>
      ${on ? '' : `<p class="muted" style="margin:.6em 0 0">Los clientes tienen hasta las ${esc(d.closeAt)} para pagar.</p>`}
      <div class="kp" style="margin-top:1em"><div>Piezas apartadas<b>${d.kpis.held}</b></div><div>Piezas pagadas<b>${d.kpis.sold}</b></div><div>Vendido (pagado)<b>${esc(d.kpis.money)}</b></div></div></div>
      <div class="card"><h3 style="margin:0 0 .6em">Productos de la venta</h3><div class="tbl"><table><thead><tr><th>Código</th><th>Producto</th><th>Precio</th><th>Stock</th><th>Apartadas</th><th>Pagadas</th><th>Disponibles</th></tr></thead><tbody>
      ${d.items.map((i) => `<tr><td><b>#${i.code}</b></td><td>${esc(i.name)}</td><td>$${i.price.toFixed(2)}</td><td><span class="stp"><button data-sact="stock" data-code="${i.code}" data-d="-1" aria-label="Quitar una pieza de #${i.code}">−</button>${i.stock}<button data-sact="stock" data-code="${i.code}" data-d="1" aria-label="Agregar una pieza a #${i.code}">+</button></span></td><td>${i.held}</td><td>${i.sold}</td><td>${i.available}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  } else if (stab === 'pagados') {
    h += '<p class="muted" style="margin:0">Solo pedidos con pago confirmado. Estos son los pedidos que hay que enviar.</p>';
    h += d.paid.length ? d.paid.map((x) => `<div class="ord${x.me ? ' mine' : ''}"><div class="top"><b>${who(x)}</b><span class="muted">${esc(x.phone)}</span></div><span>📦 ${esc(x.addr)} · pagado ${esc(x.at)}</span>${lineList(x.lines)}<span><b>Total $${x.amount.toFixed(2)}</b> <span class="muted">· rastreo ${esc(x.tracking)}</span> <span class="demo">DEMO: banco simulado</span></span></div>`).join('') : '<p class="empty">Aún no hay pedidos pagados.</p>';
  } else if (stab === 'pendientes') {
    h += d.pending.length ? d.pending.map((x) => `<div class="ord${x.me ? ' mine' : ''}"><div class="top"><b>${who(x)}</b><span>${x.tier === 'priority' ? pill('Prioridad', 'brand') : pill('Apartado rápido')} ${x.paying ? pill('Pagando', 'warn') : ''}</span></div>${lineList(x.lines)}<span><b>Total $${x.total.toFixed(2)}</b> <span class="muted">· ${esc(x.deadline)}</span></span><div class="acts"><button data-sact="cancel" data-id="${x.id}" class="ghost">Cancelar pedido</button></div></div>`).join('') : '<p class="empty">No hay apartados pendientes.</p>';
    if (d.waits.length) h += `<div class="card"><h3 style="margin:0 0 .5em">Lista de espera</h3>${d.waits.map((w) => `<div>${esc(w.name)} · #${w.code} x${w.qty}</div>`).join('')}</div>`;
  } else if (stab === 'clientes') {
    h += `<div class="card tbl"><table><thead><tr><th>Cliente</th><th>Nivel</th><th>Estado</th><th>Compras</th><th></th></tr></thead><tbody>${d.clients.map((c) => `<tr><td>${who(c)}</td><td>${pill(LEVEL[c.level] || c.level, c.level === 'nuevo' ? '' : 'brand')}</td><td>${pill(...STATUS[c.status])}</td><td>${c.paid}</td><td><span class="acts"><button data-sact="vip" data-id="${c.id}" class="ghost">${c.vip ? 'Quitar VIP' : 'Marcar VIP'}</button>${c.status === 'suspect' ? `<button data-sact="restore" data-id="${c.id}" class="ghost">Restaurar</button>` : `<button data-sact="block" data-id="${c.id}" class="ghost">${c.status === 'blocked' ? 'Desbloquear' : 'Bloquear'}</button>`}<button data-sact="forget" data-id="${c.id}" class="ghost">Eliminar datos</button></span></td></tr>`).join('')}</tbody></table></div>`;
  } else if (stab === 'historial') {
    h += `<div class="card slog">${d.log.map((l) => `<div><b>${esc(l.at)}</b>${esc(l.text)}</div>`).join('') || '<p class="empty">Sin movimientos todavía.</p>'}</div>`;
  } else if (stab === 'reglas') {
    const r = d.rules;
    h += `<div class="card"><h3 style="margin:0 0 .4em">Reglas de apartado</h3><div class="rgrid">
      <div><label for="r-q">Apartado rápido (minutos, 0 = sin límite)</label><input id="r-q" type="number" min="0" max="1380" value="${r.quick_hold_min}"></div>
      <div><label for="r-t">Prioridad por</label><select id="r-t"><option value="pieces"${r.threshold_type === 'pieces' ? ' selected' : ''}>Número de piezas</option><option value="items"${r.threshold_type === 'items' ? ' selected' : ''}>Productos distintos</option><option value="amount"${r.threshold_type === 'amount' ? ' selected' : ''}>Monto total ($)</option></select></div>
      <div><label for="r-v">Umbral de prioridad</label><input id="r-v" type="number" min="0" value="${r.threshold_value}"></div>
      <div><label for="r-w">Plazo de pago al cerrar (minutos: mín. 10, máx. 1380)</label><input id="r-w" type="number" min="10" max="1380" value="${r.pay_window_min}"></div>
      <div><label for="r-m">Máx. piezas sin pagar por cliente</label><input id="r-m" type="number" min="1" value="${r.max_unpaid}"></div>
      </div><button data-sact="rules" style="margin-top:1em">Guardar reglas</button></div>
      <div class="card"><h3 style="margin:0 0 .4em">Cobros</h3><p style="margin:0 0 .7em">${d.paused ? pill('Cobros pausados', 'bad') : pill('Cobros activos', 'ok')}</p>
      <button data-sact="pause" class="${d.paused ? '' : 'danger'}">${d.paused ? 'Reactivar cobros' : 'Pausar todos los cobros (emergencia)'}</button>
      <p class="muted" style="margin:.8em 0 0;font-size:.9em;line-height:1.5">Detiene al instante la creación de cobros CoDi nuevos para todos los clientes; quien toque Pagar recibe un aviso de que los cobros están pausados. Los apartados se conservan, aunque su plazo sigue corriendo, y los cobros ya enviados siguen vigentes hasta que venzan. Úsalo si detectas algo raro, como un precio equivocado, una falla con pey o con la cuenta que recibe el dinero, o actividad sospechosa, y reactívalo cuando esté resuelto.</p></div>`;
  }
  $('#sbody').innerHTML = h;
}
$('#sbody').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sact]');
  if (!b || !local) return;
  const a = b.dataset.sact;
  const id = +b.dataset.id;
  if (a === 'close') {
    if (confirm('¿Cerrar la venta? Se enviará el resumen y el plazo de pago a cada cliente con apartados.')) local.closeLive();
  } else if (a === 'reopen') local.reopenLive();
  else if (a === 'pause') local.togglePause();
  else if (a === 'stock') local.addStock(+b.dataset.code, +b.dataset.d);
  else if (a === 'cancel') {
    const msg = local.cancel(id);
    if (msg) alert(msg);
  } else if (a === 'forget') {
    if (!confirm('¿Eliminar los datos de este cliente? Se cancelan sus apartados y se borran su nombre, celular y dirección. Sus pagos quedan sin datos de contacto.')) return;
    const msg = local.forget(id);
    if (msg) alert(msg);
  } else if (a === 'vip') local.toggleVip(id);
  else if (a === 'block') local.toggleBlock(id);
  else if (a === 'restore') local.restore(id);
  else if (a === 'rules') {
    const n = (sel, lo, hi) => Math.min(hi, Math.max(lo, Math.round(+$(sel).value || 0)));
    local.setRules({ quick_hold_min: n('#r-q', 0, 1380), threshold_type: $('#r-t').value, threshold_value: n('#r-v', 0, 1e9), pay_window_min: n('#r-w', 10, 1380), max_unpaid: n('#r-m', 1, 1000) });
    b.textContent = 'Guardado';
  }
});

if (S.yqToken) start();
