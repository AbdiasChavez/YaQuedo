const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => '$' + Number(n || 0).toFixed(2);
const hm = (ms) => new Date(ms).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });
const dt = (ms) => new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
let tab = 'live';
let ov = null;
const LOCAL = new URLSearchParams(location.search).has('local') && window.parent !== window && typeof window.parent.yqPanelApi === 'function';

async function api(method, path, body) {
  if (LOCAL) return JSON.parse(JSON.stringify(await window.parent.yqPanelApi(method, path, body)));
  const r = await fetch('/api/panel/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) return showLogin(), Promise.reject(new Error('auth'));
  if (!r.ok) throw new Error(j.error || 'Error');
  return j;
}
// Dentro del simulador el panel mide lo mismo que su contenido; esto ubica avisos y ventanas en la parte visible.
function seen() {
  const f = window.frameElement;
  if (!f) return null;
  const r = f.getBoundingClientRect();
  const top = Math.max(0, -r.top);
  return { top, height: Math.min(window.parent.innerHeight, r.bottom) - Math.max(0, r.top) };
}
function placeInView(el) {
  let v = seen();
  if (!v) return;
  if (window.frameElement.getBoundingClientRect().top > 0) {
    window.frameElement.scrollIntoView({ block: 'start' });
    v = seen();
  }
  const head = 72;
  el.style.marginTop = v.top + head + 'px';
  el.style.marginBottom = 'auto';
  el.style.maxHeight = Math.max(320, v.height - head - 16) + 'px';
}
function toast(t) {
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = t;
  document.body.appendChild(d);
  const v = seen();
  if (v) {
    d.style.bottom = 'auto';
    d.style.top = v.top + Math.max(60, v.height - 70) + 'px';
  }
  setTimeout(() => d.remove(), 2600);
}

function showLogin() {
  $('#login').classList.remove('hide');
  $('#main').classList.add('hide');
  $('#logout').classList.add('hide');
}
$('#loginbtn').onclick = async () => {
  if (LOCAL) return;
  const r = await fetch('/api/panel/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#pw').value }) });
  if (!r.ok) return ($('#lerr').textContent = (await r.json().catch(() => ({}))).error || 'No se pudo entrar');
  $('#pw').value = '';
  boot();
};
$('#pw').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#loginbtn').click();
});
$('#logout').onclick = async () => {
  if (LOCAL) return;
  await fetch('/api/panel/logout', { method: 'POST' });
  showLogin();
};

document.querySelectorAll('nav.tabs button').forEach((b) => (b.onclick = () => {
  tab = b.dataset.tab;
  document.querySelectorAll('nav.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('section').forEach((s) => s.classList.toggle('on', s.id === 't-' + tab));
  refresh();
}));

const STATUS = { draft: ['Borrador', ''], live: ['Abierta', 'bad'], closed: ['Cerrada', ''] };
const CSTATUS = { normal: ['Normal', 'ok'], suspect: ['Sospechoso', 'warn'], blocked: ['Bloqueado', 'bad'] };
const LEVEL = { nuevo: ['Nuevo', ''], frecuente: ['Frecuente', 'brand'], vip: ['VIP', 'brand'] };
const pill = ([t, c]) => `<span class="pill ${c}">${t}</span>`;

const TIPS = {
  title: 'Así la ves tú en el panel. Al cliente no se le muestra.',
  pay_window_min: 'Tiempo que tienen los clientes para pagar después de que cierras la venta. Mínimo 10 minutos, lo que dura un cobro CoDi; máximo 23 horas, para quedar dentro de las 24 horas en que Messenger permite escribirle al cliente.',
  quick_hold_min: 'Un pedido pequeño se guarda solo estos minutos; si no se paga a tiempo, las piezas se liberan para otros. Con 0 no vence hasta el cierre.',
  threshold_type: 'Cómo se mide el umbral de prioridad: por número de piezas, por productos distintos o por monto total del pedido.',
  threshold_value: 'A partir de este valor, el pedido deja de ser rápido y se guarda hasta el cierre más el plazo de pago. Con Número de piezas y umbral 3, quien aparta 3 piezas o más conserva todo su pedido hasta el final. Con 0, todos los pedidos tienen prioridad.',
  max_unpaid: 'Cuántas piezas puede tener apartadas sin pagar un mismo cliente. Evita que una sola persona acapare el inventario.',
  score_min_level: 'Si activas la prioridad por score, desde qué nivel de cliente se aplica.',
  score_priority: 'Los clientes con buen historial de pago conservan su pedido hasta el cierre, aunque no lleguen al umbral. Los VIP siempre tienen prioridad.',
  waitlist_priority: 'Cuando se libera una pieza, se la ofrece primero a quien tiene mejor score en la lista de espera, no solo al primero que la pidió.',
  notify_cancel: 'Si cancelas un apartado desde el panel, el bot le avisa al cliente por Messenger.',
};
const edgeTip = (e) => {
  const t = e.target.closest && e.target.closest('.tip');
  if (!t) return;
  const r = t.getBoundingClientRect();
  t.classList.toggle('tl', r.left < 140);
  t.classList.toggle('tr', window.innerWidth - r.right < 140);
};
document.addEventListener('mouseover', edgeTip);
document.addEventListener('focusin', edgeTip);
const tip = (k) => `<span class="tip" tabindex="0" role="button" aria-label="Qué es esto" data-tip="${esc(TIPS[k])}">i</span>`;
function cfgForm(l) {
  const chk = (k) => (l[k] ? 'checked' : '');
  const sel = (k, v) => (l[k] === v ? 'selected' : '');
  const lab = (k, t) => `<label class="cl">${t}${tip(k)}</label>`;
  return `<div class="cfg">
    <div class="wide">${lab('title', 'Nombre')}<input name="title" value="${esc(l.title)}"></div>
    <div>${lab('pay_window_min', 'Plazo de pago (min)')}<input name="pay_window_min" type="number" min="10" max="1380" value="${l.pay_window_min}"></div>
    <div>${lab('quick_hold_min', 'Apartado (min)')}<input name="quick_hold_min" type="number" min="0" max="1380" value="${l.quick_hold_min}"></div>
    <div>${lab('threshold_type', 'Prioridad por')}<select name="threshold_type">
      <option value="pieces" ${sel('threshold_type', 'pieces')}>Piezas</option>
      <option value="items" ${sel('threshold_type', 'items')}>Productos distintos</option>
      <option value="amount" ${sel('threshold_type', 'amount')}>Monto ($)</option></select></div>
    <div>${lab('threshold_value', 'Umbral')}<input name="threshold_value" type="number" min="0" value="${l.threshold_value}"></div>
    <div>${lab('max_unpaid', 'Máx. sin pagar')}<input name="max_unpaid" type="number" min="1" value="${l.max_unpaid}"></div>
    <div>${lab('score_min_level', 'Nivel por score')}<select name="score_min_level">
      <option value="frecuente" ${sel('score_min_level', 'frecuente')}>Frecuente</option><option value="vip" ${sel('score_min_level', 'vip')}>VIP</option></select></div>
    <div class="checks">
      <label class="ck"><input type="checkbox" name="score_priority" ${chk('score_priority')}> Prioridad por score${tip('score_priority')}</label>
      <label class="ck"><input type="checkbox" name="waitlist_priority" ${chk('waitlist_priority')}> Score en lista de espera${tip('waitlist_priority')}</label>
      <label class="ck"><input type="checkbox" name="notify_cancel" ${chk('notify_cancel')}> Avisar al cancelar${tip('notify_cancel')}</label></div>
  </div>`;
}
function readCfg(root) {
  const o = {};
  root.querySelectorAll('[name]').forEach((i) => (o[i.name] = i.type === 'checkbox' ? (i.checked ? 1 : 0) : i.value));
  return o;
}


// Publicación enlazada a cada venta: el bot solo atiende comentarios de ahí.
const TYPE_TAG = { live: 'Live', reel: 'Reel', post: 'Publicación' };
const pk = { keys: [], q: '', type: 'all', posts: null, fb: false, loading: false, err: '' };
let nvDraft = null;
const fold = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function when(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return 'Hoy, ' + hm(ms);
  if (d.toDateString() === y.toDateString()) return 'Ayer';
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
}
async function loadPosts(force) {
  if ((pk.posts && !force) || pk.loading) return;
  pk.loading = true;
  try {
    const r = await api('GET', 'posts');
    pk.posts = r.posts;
    pk.fb = r.fb;
  } catch (e) {
    pk.posts = [];
    pk.err = e.message;
  }
  pk.loading = false;
  document.querySelectorAll('[data-pk]').forEach(paintList);
}
function pickerHtml(label) {
  return `<div class="pk" data-pk>
    <p class="lbl">${label}</p>
    <div class="search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input data-pkq placeholder="Busca por el texto de la publicación" value="${esc(pk.q)}" aria-label="Buscar publicación"></div>
    <div class="chips">${['all', 'live', 'reel', 'post'].map((t) => `<button type="button" class="chip ${pk.type === t ? 'on' : ''}" data-type="${t}">${t === 'all' ? 'Todo' : t === 'post' ? 'Publicaciones' : TYPE_TAG[t] + 's'}</button>`).join('')}<span class="sort">Más recientes primero</span></div>
    <div class="posts" data-pklist></div>
    <div class="or">o pega el enlace</div>
    <div class="linkin"><input data-pkurl placeholder="https://www.facebook.com/reel/…" aria-label="Enlace de la publicación"><button type="button" class="ghost" data-pkgo>Usar enlace</button></div>
  </div>`;
}
function paintList(root) {
  const box = root.querySelector('[data-pklist]');
  if (!box) return;
  if (!pk.posts) {
    box.innerHTML = '<p class="muted">Cargando tus publicaciones…</p>';
    return;
  }
  const q = fold(pk.q);
  const list = pk.posts.filter((p) => (pk.type === 'all' || p.type === pk.type) && (!q || fold(p.title).includes(q)));
  const mark = (t) => {
    const e = esc(t);
    if (!q) return e;
    const i = fold(t).indexOf(q);
    return i < 0 ? e : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
  };
  const note = pk.fb ? '' : '<p class="muted pknote">Facebook no está conectado aquí; puedes elegir las publicaciones del simulador.</p>';
  box.innerHTML = note + (list.length ? list.map((p) => `<button type="button" class="pst ${pk.keys.includes(p.key) ? 'on' : ''}" data-key="${esc(p.key)}" aria-pressed="${pk.keys.includes(p.key)}">
      ${p.thumb ? `<img src="${esc(p.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="noimg"></span>'}
      <span><span class="t">${mark(p.title)}</span><span class="m"><span class="typ ${p.live ? 'live' : ''}">${p.live ? 'EN VIVO' : TYPE_TAG[p.type]}</span>${p.sim ? '<span class="typ">Simulador</span>' : ''}${p.created ? ' ' + when(p.created) : ''}</span></span>
      <span class="rad"></span></button>`).join('') : `<p class="muted">${q ? 'No hay publicaciones con ese texto.' : 'No hay publicaciones de este tipo.'}</p>`);
}
function bindPicker(root) {
  loadPosts();
  paintList(root);
  root.querySelector('[data-pkq]').oninput = (e) => {
    pk.q = e.target.value;
    paintList(root);
  };
  root.querySelectorAll('[data-type]').forEach((b) => (b.onclick = () => {
    pk.type = b.dataset.type;
    root.querySelectorAll('[data-type]').forEach((x) => x.classList.toggle('on', x === b));
    paintList(root);
  }));
  root.querySelector('[data-pklist]').onclick = (e) => {
    const b = e.target.closest('[data-key]');
    if (!b) return;
    const k = b.dataset.key;
    pk.keys = pk.keys.includes(k) ? pk.keys.filter((x) => x !== k) : [...pk.keys, k];
    paintList(root);
  };
  root.querySelector('[data-pkgo]').onclick = async () => {
    const url = root.querySelector('[data-pkurl]').value.trim();
    if (!url) return;
    try {
      const r = await api('POST', 'posts/resolve', { url });
      if (!pk.posts.some((p) => p.key === r.post.key)) pk.posts.unshift(r.post);
      if (!pk.keys.includes(r.post.key)) pk.keys.push(r.post.key);
      pk.q = '';
      pk.type = 'all';
      root.querySelector('[data-pkq]').value = '';
      root.querySelectorAll('[data-type]').forEach((x) => x.classList.toggle('on', x.dataset.type === 'all'));
      paintList(root);
      toast('Publicación encontrada');
    } catch (e) {
      toast(e.message);
    }
  };
}
function placeBar(l) {
  const ts = l.targets || [];
  if (!ts.length) return `<div class="pbar wait"><span class="pic">🔗</span><span class="x"><b>Sin publicaciones enlazadas</b><small>El bot no atiende comentarios de esta venta hasta que la enlaces a tu live, reel o publicación.</small></span><button id="chgplace">Enlazar publicaciones</button></div>`;
  const name = (t) => (t.type === 'live' ? 'Live' : t.type === 'reel' ? 'Reel' : 'Publicación');
  const thumbs = ts.slice(0, 3).map((t) => (t.thumb ? `<img src="${esc(t.thumb)}" alt="" referrerpolicy="no-referrer">` : '<span class="pic"></span>')).join('');
  const head = ts.length === 1 ? `Enlazada a este ${ts[0].type === 'post' ? 'publicación' : name(ts[0]).toLowerCase()}`.replace('este publicación', 'esta publicación') : `Enlazada a ${ts.length} publicaciones`;
  const one = ts.length === 1 && ts[0].kind === 'fb' && ts[0].url ? `<a class="ghost btnlink" href="${esc(ts[0].url)}" target="_blank" rel="noopener">Ver en Facebook</a>` : '';
  return `<div class="pbar"><span class="thumbs">${thumbs}</span><span class="x"><b>${head}</b><small>${ts.map((t) => `${name(t)}${t.kind === 'sim' ? ' del simulador' : ''}: ${esc(t.title)}`).join(' · ')}. El bot solo atiende comentarios de aquí.</small></span>${one}<button class="ghost" id="chgplace">Cambiar</button></div>`;
}
function openPlaceDialog(l) {
  pk.keys = (l.targets || []).map((t) => t.key);
  pk.q = '';
  pk.type = 'all';
  const d = document.createElement('dialog');
  d.className = 'pdlg';
  d.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:.4em"><h3 style="margin:0">Publicaciones de la venta</h3><button type="button" class="ghost small" data-x aria-label="Cerrar">✕</button></div>
    ${pickerHtml('ELIGE UNA O VARIAS: LIVE, REEL O PUBLICACIÓN')}
    ${l.status === 'live' ? '<p class="pnote">ℹ️ La venta sigue abierta. Los apartados y cobros que ya existen se respetan; desde ahora solo se atienden comentarios de las publicaciones elegidas.</p>' : ''}
    <div class="row" style="justify-content:flex-end;margin-top:1em">${(l.targets || []).length ? '<button type="button" class="ghost" data-un style="margin-right:auto">Quitar todas</button>' : ''}<button type="button" class="ghost" data-x>Cancelar</button><button type="button" data-ok>Guardar</button></div>`;
  document.body.appendChild(d);
  const close = () => (d.close(), d.remove(), (pk.keys = []));
  const save = async (keys) => {
    try {
      await api('POST', `lives/${l.id}/link`, { keys });
      close();
      toast(keys.length ? 'Publicaciones guardadas' : 'Se quitaron las publicaciones');
      refresh();
    } catch (e) {
      toast(e.message);
    }
  };
  d.querySelectorAll('[data-x]').forEach((b) => (b.onclick = close));
  d.addEventListener('cancel', () => setTimeout(() => (d.remove(), (pk.keys = [])), 0));
  d.querySelector('[data-ok]').onclick = () => (pk.keys.length ? save(pk.keys) : toast('Elige al menos una publicación, o usa Quitar todas.'));
  if (d.querySelector('[data-un]')) d.querySelector('[data-un]').onclick = () => save([]);
  bindPicker(d.querySelector('[data-pk]'));
  d.showModal();
  placeInView(d);
}
let selV = null;
const placeShort = (v) => { const ts = v.targets || []; return !ts.length ? 'Sin publicación' : ts.length > 1 ? `${ts.length} publicaciones` : (ts[0].type === 'live' ? 'Live' : ts[0].type === 'reel' ? 'Reel' : 'Publicación') + (ts[0].kind === 'sim' ? ' del simulador' : ''); };
let genV = null;
const sel = {};
function prodPicker() {
  const ps = ov.products || [];
  if (!ps.length) return '<p class="muted">Tu catálogo está vacío. Agrega productos en la pestaña Catálogo.</p>';
  return `<div class="prods">${ps.map((p) => `<label class="prod ${sel[p.id] !== undefined ? 'on' : ''}"><input type="checkbox" data-pp="${p.id}" ${sel[p.id] !== undefined ? 'checked' : ''}><span class="pn">${esc(p.name)}</span><span class="pp">${money(p.price)}</span><span class="ps">Stock <input type="number" min="0" data-ps="${p.id}" value="${esc(sel[p.id] ?? p.stock)}" aria-label="Stock para esta venta"></span></label>`).join('')}</div>
    <p class="muted" style="margin:.4em 0 0;font-size:.85em"><span id="pcount">${Object.keys(sel).length}</span> seleccionados · el stock es el que tendrá esta venta</p>`;
}
function bindProds(root) {
  root.querySelectorAll('[data-pp]').forEach((c) => (c.onchange = () => {
    const id = c.dataset.pp;
    if (c.checked) sel[id] = root.querySelector(`[data-ps="${id}"]`).value;
    else delete sel[id];
    c.closest('.prod').classList.toggle('on', c.checked);
    root.querySelector('#pcount').textContent = Object.keys(sel).length;
  }));
  root.querySelectorAll('[data-ps]').forEach((i) => (i.oninput = () => {
    if (sel[i.dataset.ps] !== undefined) sel[i.dataset.ps] = i.value;
  }));
}
function renderLive() {
  const el = $('#t-live');
  const vs = ov.ventas || (ov.live ? [ov.live] : []);
  if (selV !== 'new' && !vs.some((v) => v.id === selV)) selV = (vs.find((v) => v.status === 'live') || vs[0] || {}).id || 'new';
  const chips = `<div class="vchips" role="tablist" aria-label="Ventas">${vs.map((v) => `<button type="button" role="tab" aria-selected="${selV === v.id}" class="vchip ${selV === v.id ? 'on' : ''}" data-v="${v.id}"><span class="vt">${esc(v.title)}</span><span class="vm">${pill(STATUS[v.status])}<small>${placeShort(v)}</small></span></button>`).join('')}<button type="button" class="vchip new ${selV === 'new' ? 'on' : ''}" data-v="new">+ Nueva venta</button></div>`;
  const l = vs.find((v) => v.id === selV);
  const bindChips = () => el.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => {
    selV = b.dataset.v === 'new' ? 'new' : +b.dataset.v;
    pk.keys = [];
    pk.q = '';
    renderLive();
  }));
  if (!l) {
    el.innerHTML = chips + `<div class="card" id="newlive"><h2>Nueva venta</h2><p class="muted" style="margin-top:-.4em">Puedes tener varias ventas abiertas a la vez, cada una en su lugar y con sus propias reglas.</p>${cfgForm({ title: 'Venta de hoy', pay_window_min: 120, quick_hold_min: 10, threshold_type: 'pieces', threshold_value: 3, max_unpaid: 10, score_priority: 1, waitlist_priority: 1, notify_cancel: 1, score_min_level: 'frecuente', ...nvDraft })}
      <p class="lbl" style="margin:1.2em 0 .45em;font-size:.75em;font-weight:700;letter-spacing:.08em;color:#9ca3af">PRODUCTOS DE ESTA VENTA</p>
      ${prodPicker()}
      ${pickerHtml('PUBLICACIONES · OPCIONAL, PUEDES ENLAZARLAS DESPUÉS')}
      <div style="margin-top:1em"><button id="create">Crear venta</button></div></div>`;
    bindChips();
    bindProds($('#newlive'));
    bindPicker($('#newlive [data-pk]'));
    const keep = (e) => { if (e.target.name) nvDraft = readCfg($('#newlive')); };
    $('#newlive').addEventListener('input', keep);
    $('#newlive').addEventListener('change', keep);
    $('#create').onclick = async () => {
      const products = Object.entries(sel).map(([id, stock]) => ({ id: +id, stock }));
      if (!products.length) return toast('Elige al menos un producto para la venta.');
      try {
        const r = await api('POST', 'lives', { ...readCfg($('#newlive')), products, keys: pk.keys });
        pk.keys = [];
        nvDraft = null;
        for (const k of Object.keys(sel)) delete sel[k];
        if (r && r.id) selV = r.id;
        toast('Venta creada');
      } catch (e) {
        toast(e.message);
      }
      refresh();
    };
    return;
  }
  if (l.status === 'closed') {
    el.innerHTML = chips + `<div class="card"><h3>${esc(l.title)} ${pill(STATUS.closed)}</h3>
      <p class="muted">Cerrada ${dt(l.closed_at)}. Los clientes tienen hasta las ${hm(l.closed_at + l.pay_window_min * 60000)} para pagar.</p>
      ${itemsTable(l, true)}<button class="ghost" id="archive">Archivar esta venta</button></div>`;
    bindChips();
    $('#archive').onclick = async () => (await api('POST', `lives/${l.id}/archive`), (selV = null), refresh());
    return;
  }
  const held = l.items.reduce((s, i) => s + i.held, 0);
  const sold = l.items.reduce((s, i) => s + i.sold, 0);
  const rev = l.items.reduce((s, i) => s + i.sold * i.price, 0);
  el.innerHTML = chips + `
    <div class="card"><div class="row" style="justify-content:space-between">
      <h2 style="margin:0">${esc(l.title)} ${pill(STATUS[l.status])}</h2>
      <div class="row">${l.status === 'draft' ? '<button id="start">Abrir venta</button>' : '<button class="danger" id="close">Cerrar venta y enviar resúmenes</button>'}</div></div>
      <div class="kpis" style="margin-top:1em">
        <div class="kpi"><span class="muted">Piezas apartadas</span><b>${held}</b></div>
        <div class="kpi"><span class="muted">Piezas pagadas</span><b>${sold}</b></div>
        <div class="kpi"><span class="muted">Vendido (pagado)</span><b>${money(rev)}</b></div>
      </div>${placeBar(l)}</div>
    <div class="card"><h3>Productos de la venta</h3>${itemsTable(l, false)}
      <div class="row" style="margin-top:.8em"><select id="addp" style="max-width:280px">${ov.products.map((p) => `<option value="${p.id}">${esc(p.name)} · ${money(p.price)}</option>`).join('')}</select>
      <input id="adds" type="number" min="0" placeholder="Stock" style="max-width:100px"><button class="ghost" id="addbtn">Agregar a la venta</button></div></div>
    <div class="grid2">
      <div class="card"><h3>Lista para tu publicación</h3>
        <p class="muted" style="margin-top:-.3em">Genera el texto con los productos y códigos de esta venta para pegarlo en la descripción de tu live, reel o publicación.</p>
        ${genV === l.id ? `<textarea readonly id="pinned">${esc(l.pinned)}</textarea><div class="row" style="margin-top:.5em"><button id="copy">Copiar</button><button class="ghost" id="gen">Volver a generar</button></div>` : '<button id="gen">Generar lista de productos</button>'}</div>
      <div class="card" id="cfg"><h3>Reglas de apartado</h3>${cfgForm(l)}<div style="margin-top:1em"><button id="savecfg">Guardar reglas</button></div></div>
    </div>`;
  bindChips();
  $('#chgplace').onclick = () => openPlaceDialog(l);
  if ($('#start')) $('#start').onclick = async () => {
    try {
      await api('POST', `lives/${l.id}/start`);
      toast('¡Venta abierta!');
    } catch (e) {
      toast(e.message);
    }
    refresh();
  };
  if ($('#close')) $('#close').onclick = async () => {
    if (!confirm('¿Cerrar la venta? Se enviará el resumen y el plazo de pago a cada cliente con apartados.')) return;
    await api('POST', `lives/${l.id}/close`);
    toast('Venta cerrada, resúmenes enviados');
    refresh();
  };
  $('#gen').onclick = () => {
    genV = l.id;
    renderLive();
    toast('Lista generada');
  };
  if ($('#copy')) $('#copy').onclick = () => navigator.clipboard.writeText(l.pinned).then(() => toast('Copiado'), () => ($('#pinned').select(), toast('Selecciona y copia el texto')));
  $('#savecfg').onclick = async () => (await api('PATCH', `lives/${l.id}`, readCfg($('#cfg'))), toast('Reglas guardadas'), refresh());
  $('#addbtn').onclick = async () => {
    await api('POST', `lives/${l.id}/items`, { productId: +$('#addp').value, stock: $('#adds').value });
    toast('Producto vinculado');
    refresh();
  };
  bindItems();
}

function itemsTable(l, ro) {
  return `<table><tr><th>Código</th><th>Producto</th><th>Precio</th><th>Stock</th><th>Apartadas</th><th>Pagadas</th><th>Disponibles</th>${ro ? '' : '<th>Activo</th><th></th>'}</tr>
    ${l.items.map((i) => `<tr data-item="${i.id}"><td><b>#${i.code}</b></td><td>${esc(i.name)}</td><td>${money(i.price)}</td>
      <td>${ro ? i.stock : `<input type="number" min="0" value="${i.stock}" class="st">`}</td><td>${i.held}</td><td>${i.sold}</td>
      <td>${i.available > 0 ? i.available : pill(['Agotado', 'bad'])}</td>
      ${ro ? '' : `<td><input type="checkbox" class="ac" ${i.active ? 'checked' : ''} style="width:auto"></td><td><button class="ghost small sv">Guardar</button></td>`}</tr>`).join('')}</table>`;
}
function bindItems() {
  document.querySelectorAll('tr[data-item]').forEach((tr) => {
    const b = tr.querySelector('.sv');
    if (!b) return;
    b.onclick = async () => {
      await api('PATCH', 'items/' + tr.dataset.item, { stock: +tr.querySelector('.st').value, active: tr.querySelector('.ac').checked });
      toast('Guardado');
      refresh();
    };
  });
}

const BOT_NOTE = '<p class="muted" style="margin-top:-.4em"><span class="demo">DEMO</span> Los registros marcados SIMULADO son ficticios: clientes de ambiente que apartan y pagan con un banco simulado. Solo los del jurado son reales y generan un cobro CoDi de $0.01.</p>';
const LOCAL_NOTE = '<p class="muted" style="margin-top:-.4em"><span class="demo">DEMO</span> Este panel funciona solo en tu navegador: los registros marcados SIMULADO son clientes ficticios, los pagos son de un banco simulado y nada se guarda.</p>';
const botNote = (list) => (LOCAL ? LOCAL_NOTE : list.some((o) => o.csim === 'bot') ? BOT_NOTE : '');
const simTag = (m) => (m === 'bot' ? ' <span class="demo">SIMULADO</span>' : m === 'jurado' ? ' ' + pill(['Jurado · real', 'ok']) : '');
async function renderPaid() {
  const { paid, pending } = await api('GET', 'orders');
  counts(paid, pending);
  const groups = {};
  for (const o of paid) (groups[o.client_id] ||= { name: o.cname, phone: o.cphone, sim: o.csim, orders: [] }).orders.push(o);
  const html = Object.values(groups).map((g) => `<div class="order"><div class="row" style="justify-content:space-between"><h3>${esc(g.name)}${simTag(g.sim)}</h3><span class="muted">${g.phone ? '📱 ' + esc(g.phone) : ''}</span></div>
    ${g.orders.map((o) => `<div style="margin-top:.5em"><div class="muted">${o.lname ? `<span class="vtag">${esc(o.lname)}</span> ` : ''}📦 ${esc(o.address || 'Sin dirección')} · pagado ${dt(o.paid_at)} ${o.flagged ? pill(['Revisar: pieza no disponible', 'bad']) : ''}</div>
      <ul>${o.lines.map((l) => `<li>#${l.code} ${esc(l.name)} x${l.qty} — ${money(l.qty * l.price)}</li>`).join('')}</ul>
      <div><b>Total ${money(o.total)}</b> <span class="muted">· cobro CoDi ${money(o.charge && o.charge.amount)} · rastreo ${esc((o.charge && o.charge.tracking_key) || '—')}</span>${o.charge && o.charge.simulated ? ' <span class="demo">DEMO: banco simulado</span>' : o.charge && o.charge.amount < o.total ? ' <span class="demo">DEMO: cobro limitado</span>' : ''}</div></div>`).join('')}</div>`).join('');
  $('#t-pagados').innerHTML = `<p class="muted">Solo pedidos con pago confirmado por el webhook firmado de pey. Estos son los pedidos que hay que enviar.</p>` + botNote(paid) + (html || '<div class="card muted">Aún no hay pedidos pagados.</div>');
}

async function renderPending() {
  const { paid, pending } = await api('GET', 'orders');
  counts(paid, pending);
  $('#t-pendientes').innerHTML = `<p class="muted">Apartados sin pagar. Mientras un cliente tiene un cobro activo, no se puede cancelar: la cancelación se aplica al vencer ese cobro.</p>` + botNote(pending) + (pending.map((o) => `
    <div class="order"><div class="row" style="justify-content:space-between">
      <h3>${esc(o.cname)}${simTag(o.csim)} ${pill(CSTATUS[o.cstatus])} ${pill(o.tier === 'priority' ? ['Prioritario', 'brand'] : ['Rápido', ''])}${o.lname ? ` <span class="vtag">${esc(o.lname)}</span>` : ''}</h3>
      <span class="muted">${Number.isFinite(o.deadline) && o.deadline ? 'hasta ' + hm(o.deadline) : 'hasta el cierre de la venta'}</span></div>
      ${o.charge ? `<div>${pill(['Cobro activo hasta ' + hm(o.charge.expires_at), 'warn'])}</div>` : ''}
      ${o.cancel_pending ? `<div>${pill(['Se cancelará al vencer el cobro', 'bad'])}</div>` : ''}
      <ul>${o.lines.map((l) => `<li>#${l.code} ${esc(l.name)} x${l.qty} — ${money(l.qty * l.price)} ${o.charge ? '' : `<button class="ghost small" data-cline="${l.id}">Quitar</button>`}</li>`).join('')}</ul>
      <div class="row"><b>Total ${money(o.total)}</b><span class="muted">· cobros generados ${o.charges_count}/3</span></div>
      <div class="row" style="margin-top:.5em">${o.cancel_pending ? '' : `<button class="ghost small" data-cancel="${o.id}">${o.charge ? 'Cancelar al vencer el cobro' : 'Cancelar pedido'}</button>`}
        <button class="danger small" data-block="${o.client_id}">Cancelar todo y bloquear</button></div></div>`).join('') || '<div class="card muted">No hay apartados pendientes.</div>');
}
function counts(paid, pending) {
  $('#cpaid').textContent = paid.length;
  $('#cpaid').classList.toggle('hide', !paid.length);
  $('#cpend').textContent = pending.length;
  $('#cpend').classList.toggle('hide', !pending.length);
}

async function renderClients() {
  const cs = await api('GET', 'clients');
  $('#t-clientes').innerHTML = `<div class="card"><p class="muted">El score sube con pedidos pagados y baja con pedidos vencidos, cancelaciones y sospechas. La prioridad nunca exime de las reglas.</p>
    <p class="muted">Si un cliente pide que borres sus datos, usa "Eliminar datos": se borran su nombre, celular y dirección, y sus pagos quedan en el historial sin datos de contacto.</p>
    <table><tr><th>Cliente</th><th>Canal</th><th>Nivel</th><th>Score</th><th>Pagados</th><th>Vencidos</th><th>Cancelados</th><th>Estado</th><th>Acciones</th></tr>
    ${cs.map((c) => `<tr><td>${esc(c.name || 'Sin nombre')}</td><td>${(c.channel === 'sim' ? (c.mode === 'bot' ? 'Cliente simulado <span class="demo">FICTICIO</span>' : `Simulador · ${c.mode === 'jurado' ? 'jurado' : 'general'} <span class="demo">DEMO</span>`) : { messenger: 'Messenger', seed: 'Ejemplo precargado <span class="demo">DEMO</span>' }[c.channel] || esc(c.channel))}</td>
      <td>${pill(LEVEL[c.score.level])}${c.vip ? ' <span class="muted">(manual)</span>' : ''}</td><td>${c.score.value}</td><td>${c.score.paid}</td><td>${c.score.expired}</td><td>${c.score.byClient || 0}</td>
      <td>${pill(CSTATUS[c.status])}</td><td class="row">
        <button class="ghost small" data-cact="${c.vip ? 'unvip' : 'vip'}" data-id="${c.id}">${c.vip ? 'Quitar VIP' : 'Marcar VIP'}</button>
        ${c.status === 'suspect' ? `<button class="ghost small" data-cact="unsuspect" data-id="${c.id}">Quitar de sospechosos</button>` : ''}
        ${c.status === 'blocked' ? `<button class="ghost small" data-cact="unblock" data-id="${c.id}">Desbloquear</button>` : `<button class="danger small" data-block="${c.id}">Bloquear</button>`}
        <button class="ghost small" data-forget="${c.id}" data-name="${esc(c.name || 'este cliente')}">Eliminar datos</button>
      </td></tr>`).join('')}</table></div>`;
}

function renderCatalog() {
  $('#t-catalogo').innerHTML = `<div class="card"><h3>Catálogo</h3><table><tr><th>Producto</th><th>Precio</th><th>Stock base</th><th></th></tr>
    ${ov.products.map((p) => `<tr data-prod="${p.id}"><td><input class="pn" value="${esc(p.name)}" style="width:100%"></td><td><input class="pp" type="number" step="0.01" value="${p.price}"></td>
      <td><input class="ps" type="number" min="0" value="${p.stock}"></td><td class="row"><button class="ghost small psv">Guardar</button><button class="ghost small pdel">Quitar</button></td></tr>`).join('')}</table></div>
    <div class="card"><h3>Agregar producto</h3><div class="cfg"><div><label>Nombre</label><input id="nn"></div><div><label>Precio</label><input id="np" type="number" step="0.01"></div><div><label>Stock</label><input id="ns" type="number" min="0" value="1"></div></div>
      <div style="margin-top:1em"><button id="nadd">Agregar</button></div></div>`;
  document.querySelectorAll('tr[data-prod]').forEach((tr) => {
    tr.querySelector('.psv').onclick = async () => (await api('PATCH', 'products/' + tr.dataset.prod, { name: tr.querySelector('.pn').value, price: +tr.querySelector('.pp').value, stock: +tr.querySelector('.ps').value }), toast('Guardado'), refresh());
    tr.querySelector('.pdel').onclick = async () => (await api('DELETE', 'products/' + tr.dataset.prod), refresh());
  });
  $('#nadd').onclick = async () => {
    if (!$('#nn').value || !$('#np').value) return toast('Nombre y precio son obligatorios');
    await api('POST', 'products', { name: $('#nn').value, price: +$('#np').value, stock: +$('#ns').value });
    toast('Producto agregado');
    refresh();
  };
}

const EVENT = { live_iniciado: 'venta abierta', live_cerrado: 'venta cerrada', live: 'venta', venta: 'venta', venta_lugar: 'publicaciones de la venta', producto_vinculado: 'producto agregado a la venta', stock_ajustado: 'stock ajustado' };
async function renderAudit() {
  const a = await api('GET', 'audit');
  $('#t-historial').innerHTML = `<div class="card log">${a.map((e) => `<div><span class="muted">${dt(e.created_at)}</span> · <b>${esc(EVENT[e.type] || e.type.replace(/_/g, ' '))}</b>${e.cname ? ' · ' + esc(e.cname) : ''}${e.detail ? ' · ' + esc(e.detail) : ''}</div>`).join('') || 'Sin movimientos.'}</div>`;
}

const KILL_HELP = 'Detiene al instante la creación de cobros CoDi nuevos para todos los clientes; quien toque Pagar recibe un aviso de que los cobros están pausados. Los apartados se conservan, aunque su plazo sigue corriendo, y los cobros ya enviados siguen vigentes hasta que venzan. Úsalo si detectas algo raro, como un precio equivocado, una falla con pey o con la cuenta que recibe el dinero, o actividad sospechosa, y reactívalo cuando esté resuelto.';
function renderSettings() {
  const m = ov.mode;
  $('#t-ajustes').innerHTML = `<div class="card"><h3>Cobros</h3>
    <p>${ov.settings.charges_enabled ? pill(['Cobros activos', 'ok']) : pill(['Cobros pausados', 'bad'])}</p>
    <button class="${ov.settings.charges_enabled ? 'danger' : ''}" id="kill">${ov.settings.charges_enabled ? 'Pausar todos los cobros (emergencia)' : 'Reactivar cobros'}</button>
    <p class="muted" style="margin:.8em 0 0;font-size:.9em;line-height:1.5">${KILL_HELP}</p>
    </div>
    <div class="card"><h3>Cancelaciones</h3>
      <p class="muted">Tus clientes pueden cancelar su pedido desde Messenger con el botón "Cancelar pedido". Si alguien cancela muchas veces, pasa a sospechoso: ya no puede pagar sus pedidos hasta que lo quites de sospechosos en Clientes.</p>
      <div class="row"><label for="climit" style="margin:0">Marcar como sospechoso al cancelar</label><input id="climit" type="number" min="1" max="100" value="${ov.settings.cancel_limit}" style="width:5.5em"><span class="muted">pedidos</span><button class="ghost" id="climsave">Guardar</button></div>
    </div>
    <details class="card" id="bottexts"${btOpen ? ' open' : ''}><summary><h3>Mensajes del bot</h3><span class="muted">Personaliza lo que dice el bot en Messenger</span></summary>
      <p class="muted">Cambia lo que el bot dice en Messenger. Las piezas, montos, horas y la evidencia del pago se agregan solos.${m.local ? ' En el modo general, los cambios solo aplican en tu navegador.' : ''}</p>
      ${ov.botTexts.map((f) => `<label for="bt-${f.key}">${esc(f.label)}</label><textarea id="bt-${f.key}" data-bt="${f.key}" maxlength="300" rows="2" placeholder="${esc(f.def)}">${esc(draft[f.key] ?? f.value)}</textarea><p class="muted bth">${esc(f.hint)}</p>`).join('')}
      <div class="row"><button id="btsave">Guardar mensajes</button><button class="ghost" id="btreset">Restaurar originales</button></div></details>
    <div class="minis">
      <div class="card mini"><h3>Límites de la demo <span class="demo">SOLO DEMO</span></h3>
        <p>${m.local ? `Modo general: ${ov.counters.chargesToday} cobros simulados, sin dinero real` : `Hoy: ${ov.counters.chargesToday}/${ov.counters.dailyCap} cobros · 3 por celular al día · máximo ${m.maxAmount > 0 ? money(m.maxAmount) : 'sin tope'} por cobro`}</p></div>
      <div class="card mini"><h3>Conexiones</h3>
        <p>pey ${m.mock ? pill(['Simulado', 'warn']) : pill(['Producción', 'ok'])} · Messenger ${m.local ? pill(['Simulado', 'warn']) : m.messenger ? pill(['Conectado', 'ok']) : pill(['Sin conectar', ''])}${m.local ? '' : ' · <a href="/simulador" target="_blank">Simulador</a>'}</p></div>
    </div>`;
  $('#climsave').onclick = async () => {
    try {
      await api('POST', 'settings', { cancel_limit: +$('#climit').value });
      toast('Límite guardado');
      refresh();
    } catch (e) {
      toast(e.message);
    }
  };
  $('#kill').onclick = async () => (await api('POST', 'settings', { charges_enabled: !ov.settings.charges_enabled }), refresh());
  $('#bottexts').addEventListener('toggle', () => (btOpen = $('#bottexts').open));
  $('#bottexts').querySelectorAll('[data-bt]').forEach((ta) => ta.addEventListener('input', () => (draft[ta.dataset.bt] = ta.value)));
  $('#btsave').onclick = async () => {
    const bot_texts = {};
    $('#bottexts').querySelectorAll('[data-bt]').forEach((ta) => (bot_texts[ta.dataset.bt] = ta.value));
    await api('POST', 'settings', { bot_texts });
    draft = {};
    toast('Mensajes guardados');
    refresh();
  };
  $('#btreset').onclick = async () => {
    if (!confirm('¿Regresar todos los mensajes del bot a su texto original?')) return;
    await api('POST', 'settings', { bot_texts: {} });
    draft = {};
    toast('Mensajes restaurados');
    refresh();
  };
}
let draft = {};
let btOpen = false;

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.cancel) {
      const r = await api('POST', `orders/${b.dataset.cancel}/cancel`);
      toast(r.pending ? 'Se cancelará al vencer el cobro' : 'Pedido cancelado');
    } else if (b.dataset.cline) {
      await api('POST', `order-items/${b.dataset.cline}/cancel`);
      toast('Pieza quitada');
    } else if (b.dataset.block) {
      if (!confirm('¿Cancelar todos sus apartados y bloquear a este cliente?')) return;
      await api('POST', `clients/${b.dataset.block}/block`);
      toast('Cliente bloqueado');
    } else if (b.dataset.forget) {
      if (!confirm(`¿Eliminar los datos de ${b.dataset.name}? Se cancelan sus apartados y se borran su nombre, celular y dirección. Sus pagos quedan en el historial sin datos de contacto. No se puede deshacer.`)) return;
      await api('DELETE', `clients/${b.dataset.forget}`);
      toast('Datos del cliente eliminados');
    } else if (b.dataset.cact) {
      await api('POST', `clients/${b.dataset.id}/${b.dataset.cact}`);
      toast('Listo');
    } else return;
    refresh();
  } catch (err) {
    if (err.message !== 'auth') toast(err.message);
  }
});

let busy = false;
if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embed');
function topbarHeight() {
  const t = document.querySelector('.topbar');
  if (t) document.documentElement.style.setProperty('--tbh', t.offsetHeight + 'px');
}
topbarHeight();
window.addEventListener('resize', topbarHeight);
if ('ResizeObserver' in window && document.querySelector('.topbar')) new ResizeObserver(topbarHeight).observe(document.querySelector('.topbar'));

async function refresh() {
  if (busy) return;
  busy = true;
  try {
    ov = await api('GET', 'overview');
    $('#warnings').innerHTML = (ov.warnings || []).map((w) => `<div>⚠️ ${esc(w)}</div>`).join('');
    $('#warnings').classList.toggle('hide', !(ov.warnings || []).length);
    $('#modepill').innerHTML = (ov.mode.mock ? pill(['pey simulado', 'warn']) : pill(['pey producción', 'ok'])) + (ov.mode.maxAmount > 0 ? ' <span class="demo">DEMO: cobros de ' + money(ov.mode.maxAmount) + '</span>' : '');
    if (tab === 'live') renderLive();
    if (tab === 'pagados') await renderPaid();
    if (tab === 'pendientes') await renderPending();
    if (tab === 'clientes') await renderClients();
    if (tab === 'catalogo') renderCatalog();
    if (tab === 'historial') await renderAudit();
    if (tab === 'ajustes') renderSettings();
    if (tab === 'live') {
      const { paid, pending } = await api('GET', 'orders');
      counts(paid, pending);
    }
  } finally {
    busy = false;
  }
}

let timer = null;
function editing() {
  const a = document.activeElement;
  return !!a && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName) && a.id !== 'pinned' && a.offsetParent !== null && !!a.closest('#main');
}
function soon(delay = 400) {
  clearTimeout(timer);
  timer = setTimeout(() => (editing() ? soon(2000) : refresh().catch(() => {})), delay);
}

function stream() {
  const es = new EventSource('/api/panel/stream');
  es.addEventListener('panel', () => soon());
  es.addEventListener('live', () => soon());
  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) setTimeout(stream, 5000);
  };
}

let started = false;
async function boot() {
  try {
    await refresh();
  } catch (e) {
    showLogin();
    return;
  }
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  $('#login').classList.add('hide');
  $('#main').classList.remove('hide');
  $('#logout').classList.remove('hide');
  if (started) return;
  started = true;
  if (LOCAL) window.parent.yqPanelSubscribe(() => soon(150));
  else stream();
  setInterval(() => document.visibilityState === 'visible' && soon(0), 20000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && soon(0));
}
boot();
