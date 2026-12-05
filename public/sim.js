const $ = (s) => document.querySelector(s);
const S = sessionStorage;
let mock = true;

const qs = new URLSearchParams(location.search);
if (qs.get('code')) S.yqCode = qs.get('code');
$('#code').value = S.yqCode || '';

const headers = () => ({ 'Content-Type': 'application/json', 'x-demo-code': S.yqCode || '', 'x-sim-token': S.yqToken || '' });
async function api(path, body) {
  const r = await fetch('/api/sim/' + path, body ? { method: 'POST', headers: headers(), body: JSON.stringify(body) } : { headers: headers() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Error'), { status: r.status });
  return j;
}

$('#enter').onclick = async () => {
  S.yqCode = $('#code').value.trim();
  if (!$('#consent').checked) return ($('#gerr').textContent = 'Acepta el aviso de privacidad para continuar');
  try {
    const r = await api('join', { name: $('#name').value.trim(), persona: $('#persona').value, consent: true });
    S.yqToken = r.token;
    start();
  } catch (e) {
    $('#gerr').textContent = e.status === 401 ? 'Código incorrecto' : e.status === 429 ? 'Demasiados intentos, espera un momento' : e.message;
  }
};

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

async function loadState() {
  const s = await api('state');
  mock = s.mock;
  $('#me').textContent = `${s.me.name} · cliente ${s.me.level}`;
  const st = s.live ? s.live.status : 'none';
  const on = st === 'live';
  $('#lbadge').textContent = on ? 'EN VIVO' : st === 'closed' ? 'TERMINÓ' : st === 'draft' ? 'PRÓXIMAMENTE' : 'SIN LIVE';
  $('#lbadge').classList.toggle('off', !on);
  $('#ltitle').textContent = s.live ? s.live.title : 'Sin live activo';
  const pinned = $('#pinned');
  pinned.className = on ? 'pinned' : 'ended';
  pinned.textContent = on ? s.live.pinned.split('\n\n')[0]
    : st === 'closed' ? `El live terminó a las ${s.live.closedAt}. Ya no se apartan piezas por comentarios. Si tienes apartados, págalos desde Messenger antes de la hora que indica tu resumen. Fuera del live, el bot no está en servicio para pedidos nuevos.`
    : st === 'draft' ? 'El live aún no empieza. El bot solo toma pedidos durante el live; cuando la tienda lo inicie, aquí verás los productos.'
    : 'No hay ningún live por ahora. El bot solo toma pedidos durante el live.';
  $('#ctext').disabled = !on;
  $('#cform button').disabled = !on;
  $('#ctext').placeholder = on ? 'Comenta, por ejemplo: QUIERO #3 o QUIERO 2 #3' : 'Los comentarios se abren cuando el live está en vivo';
  $('#items').classList.toggle('hide', !on);
  $('#items').innerHTML = s.items.map((i) => `<div class="item ${i.available > 0 ? '' : 'out'}"><b>#${i.code}</b> ${esc(i.name)} · $${i.price} · ${i.available > 0 ? 'quedan ' + i.available : 'agotado'}</div>`).join('');
  $('#modenote').textContent = mock
    ? 'SOLO DEMO · pey en modo simulado: el cobro CoDi se representa con una tarjeta de “app bancaria”. En la implementación real, el cobro llega como notificación a la app del banco del cliente por el monto real del pedido.'
    : 'SOLO DEMO · Todos los cobros son de $0.01, sin importar el precio, y se depositan en la cuenta de pruebas de pey. Llegan como notificación a la app de tu banco y los pagas tú. En la implementación real se cobra el monto del pedido y el dinero va a la cuenta del vendedor.';
}

let lastQuick = [];
function render(m) {
  const chat = $('#chat');
  if (m.fromComment) chat.insertAdjacentHTML('beforeend', `<div class="from">Respuesta privada a tu comentario “${esc(m.fromComment)}”</div>`);
  const btns = (m.buttons || []).map((b) => `<button data-p="${esc(b.payload)}" data-t="${esc(b.title)}">${esc(b.title)}</button>`).join('');
  chat.insertAdjacentHTML('beforeend', `<div class="b ${m.dir}">${esc(m.text)}${btns ? `<div class="btns">${btns}</div>` : ''}</div>`);
  if (m.bankAccept && mock) {
    chat.insertAdjacentHTML('beforeend', `<div class="bank"><span class="demo">SOLO DEMO</span> 🏦 <b>Tu app bancaria (simulada)</b><br>Cobro CoDi pendiente de “Ya Quedo”.<br><button class="small" data-bank="${m.bankAccept}" style="margin-top:.5em">Aceptar pago</button></div>`);
  }
  if (m.dir === 'bot') lastQuick = m.quick || [];
  $('#quick').innerHTML = lastQuick.map((q) => `<button data-p="${esc(q.payload)}" data-t="${esc(q.title)}">${esc(q.title)}</button>`).join('');
  chat.scrollTop = chat.scrollHeight;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.p) {
    lastQuick = [];
    $('#quick').innerHTML = '';
    await api('postback', { payload: b.dataset.p, title: b.dataset.t });
  } else if (b.dataset.bank) {
    b.disabled = true;
    try {
      await api('bank-accept', { chargeId: +b.dataset.bank });
      b.textContent = 'Pago enviado ✓';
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
  await api('comment', { text: t });
};
$('#mform').onsubmit = async (e) => {
  e.preventDefault();
  const t = $('#mtext').value.trim();
  if (!t) return;
  $('#mtext').value = '';
  await api('message', { text: t });
};

async function start() {
  try {
    await loadState();
  } catch (e) {
    S.removeItem('yqToken');
    $('#gate').classList.remove('hide');
    $('#app').classList.add('hide');
    return;
  }
  $('#gate').classList.add('hide');
  $('#app').classList.remove('hide');
  $('#chat').innerHTML = '';
  (await api('messages')).forEach(render);
  const es = new EventSource(`/api/sim/stream?code=${encodeURIComponent(S.yqCode)}&token=${encodeURIComponent(S.yqToken)}`);
  es.addEventListener('sim', (ev) => render(JSON.parse(ev.data)));
  es.addEventListener('live', () => loadState());
  es.addEventListener('comments', (ev) => {
    const c = JSON.parse(ev.data);
    const box = $('#comments');
    box.insertAdjacentHTML('beforeend', `<div><b>${esc(c.name)}</b>${esc(c.text)}</div>`);
    box.scrollTop = box.scrollHeight;
  });
}

if (S.yqToken) start();
