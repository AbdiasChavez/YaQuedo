const $ = (s) => document.querySelector(s);
const S = sessionStorage;
let mock = true;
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
  jurado: 'Demo privada para el jurado: mismo flujo, pero el cobro CoDi llega a la app de tu banco. Necesitas la clave que viene en las instrucciones de la entrega.',
};
function setPick(m) {
  pick = m;
  document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-checked', b.dataset.mode === m ? 'true' : 'false'));
  $('#modehint').textContent = HINT[m];
  $('#gatetext').textContent = GATE[m];
  $('#codebox').classList.toggle('hide', m !== 'jurado');
  $('#jurychecks').classList.toggle('hide', m !== 'jurado');
  $('#gennote').classList.toggle('hide', m === 'jurado');
}
document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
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

async function loadState() {
  const s = local ? local.state() : await api('state');
  mock = s.mock;
  myName = s.me.name;
  $('#me').textContent = `${s.me.name} · cliente ${s.me.level}`;
  const st = s.live ? s.live.status : 'none';
  const on = st === 'live';
  $('#lbadgetxt').textContent = on ? 'EN VIVO' : st === 'closed' ? 'TERMINÓ' : st === 'draft' ? 'PRÓXIMAMENTE' : 'SIN LIVE';
  $('#lbadge').classList.toggle('off', !on);
  $('#ltitle').textContent = s.live ? s.live.title : 'Sin live activo';
  $('#pinned').textContent = s.live ? s.live.pinned.split('\n\n')[0].replace(/^\S*\s*Para pedir/, 'Para pedir') : '';
  $('#pinwrap').classList.toggle('hide', !on);
  $('#board').classList.toggle('hide', !on);
  const ended = $('#ended');
  ended.classList.toggle('hide', on);
  ended.textContent = st === 'closed' ? `El live terminó a las ${s.live.closedAt}. Ya no se apartan piezas por comentarios. Si tienes apartados, págalos desde Messenger antes de la hora que indica tu resumen. Fuera del live, el bot no está en servicio para pedidos nuevos.`
    : st === 'draft' ? 'El live aún no empieza. El bot solo toma pedidos durante el live; cuando la tienda lo inicie, aquí verás los productos.'
    : 'No hay ningún live por ahora. El bot solo toma pedidos durante el live.';
  $('#ctext').disabled = !on;
  $('#cform button').disabled = !on;
  $('#ctext').placeholder = on ? 'Escribe un comentario…' : 'Los comentarios se abren cuando el live está en vivo';
  $('#items').innerHTML = s.items.map((i) => {
    const out = i.available <= 0;
    const tag = out ? 'agotado' : 'quedan ' + i.available;
    const mine = i.mine ? `<span class="tg mine">tienes ${i.mine}</span>` : '';
    const wait = i.waiting ? `<span class="tg wait">en espera ${i.waiting}</span>` : '';
    return `<span class="row-i ${out && !i.mine ? 'out' : ''}"><b>#${i.code}</b><span class="nm">${esc(i.name)} · $${i.price}</span><span class="tgs">${mine}${wait}<span class="tg ${i.available === 1 ? 'last' : ''}${out ? ' none' : ''}">${tag}</span></span></span>`;
  }).join('');
  const jur = s.me.mode === 'jurado';
  setPick(s.me.mode);
  $('#modehint').textContent = jur ? 'Estás en modo jurado.' : 'Estás en modo general.';
  $('#modenote').textContent = mock
    ? 'SOLO DEMO · Modo general: todo ocurre en tu navegador y nada se guarda. El cobro CoDi se simula con una tarjeta de “banco simulado”, por el monto real del pedido y sin dinero real. En la implementación real, el cobro llega como notificación a la app del banco del cliente.'
    : 'SOLO DEMO · Modo jurado: todos los cobros son de $0.01, sin importar el precio, y se depositan en la cuenta de pruebas de pey. Llegan como notificación a la app de tu banco y los pagas tú. En la implementación real se cobra el monto del pedido y el dinero va a la cuenta del vendedor.';
}

let lastQuick = [];
function render(m) {
  const chat = $('#chat');
  if (m.fromComment) chat.insertAdjacentHTML('beforeend', `<div class="from">Respuesta privada a tu comentario “${esc(m.fromComment)}”</div>`);
  const btns = (m.buttons || []).map((b) => `<button data-p="${esc(b.payload)}" data-t="${esc(b.title)}">${esc(b.title)}</button>`).join('');
  const paid = m.dir === 'bot' && /¡Ya quedó!/.test(m.text || '');
  const text = paid ? esc(m.text.replace(/^\S*\s*¡Ya quedó!/, '¡Ya quedó!')) : esc(m.text);
  const body = paid ? `<span class="ck yq-burst"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0f0f10" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span>${text}${btns ? `<div class="btns">${btns}</div>` : ''}</span>` : `${text}${btns ? `<div class="btns">${btns}</div>` : ''}`;
  chat.insertAdjacentHTML('beforeend', `<div class="b ${m.dir} yq-in${paid ? ' ok' : ''}">${body}</div>`);
  if (m.bankAccept && mock) {
    chat.insertAdjacentHTML('beforeend', `<div class="bankc yq-in"><b>SOLO DEMO · banco simulado.</b> En el modo general el cobro no llega a un banco real. En el modo jurado, y en la implementación real, este paso se hace en la app del banco.<br><button class="small" data-bank="${m.bankAccept}">Simular que pagué</button></div>`);
  }
  if (m.dir === 'bot') lastQuick = m.quick || [];
  $('#quick').innerHTML = lastQuick.map((q) => `<button data-p="${esc(q.payload)}" data-t="${esc(q.title)}">${esc(q.title)}</button>`).join('');
  chat.scrollTop = chat.scrollHeight;
  if (m.dir === 'bot' && started && window.innerWidth < 860) {
    const r = $('.msgr').getBoundingClientRect();
    if (r.top > window.innerHeight - 120) $('#jump').classList.remove('hide');
  }
}
$('#jump').onclick = () => {
  $('#jump').classList.add('hide');
  $('.msgr').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
window.addEventListener('scroll', () => {
  if ($('.msgr').getBoundingClientRect().top < window.innerHeight - 120) $('#jump').classList.add('hide');
}, { passive: true });

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.p) {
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
  $('#chat').innerHTML = '';
  (await api('messages')).forEach(render);
  started = true;
  const es = new EventSource(`/api/sim/stream?code=${encodeURIComponent(S.yqCode)}&token=${encodeURIComponent(S.yqToken)}`);
  es.addEventListener('sim', (ev) => render(JSON.parse(ev.data)));
  es.addEventListener('live', () => loadState());
  es.addEventListener('comments', (ev) => addComment(JSON.parse(ev.data)));
}

function addComment(c) {
  const box = $('#comments');
  const me = c.name === myName;
  box.insertAdjacentHTML('beforeend', `<p class="cm yq-in${me ? ' me' : ''}"><span class="ini">${esc((c.name || '?')[0].toUpperCase())}</span><b>${esc(c.name)}</b> ${esc(c.text)}</p>`);
  while (box.children.length > 4) box.firstElementChild.remove();
}

async function startLocal(name, persona) {
  local = window.YQLocal({ onMsg: render, onLive: () => loadState(), onComment: addComment });
  $('#gate').classList.add('hide');
  $('#app').classList.remove('hide');
  $('#chat').innerHTML = '';
  await local.join(name, persona);
  started = true;
}

if (S.yqToken) start();
