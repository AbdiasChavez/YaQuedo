// Modo general del simulador: todo ocurre en este navegador, incluido el panel del vendedor.
// No se envía ni se guarda nada en el servidor; solo se lee el catálogo del live.
window.YQLocal = function YQLocal({ onMsg, onLive, onComment, onSeller }) {
  const VA = window.YQValidate;
  const PAY = { title: 'Pagar', payload: 'PAGAR' };
  const SUMMARY = { title: 'Mi pedido', payload: 'RESUMEN' };
  const CANCEL = { title: 'Cancelar pedido', payload: 'CANCELAR' };
  const MIN = 60000;
  const TZ = 'America/Mexico_City';
  const money = (n) => '$' + Number(n).toFixed(2);
  const hour = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(t).map((x) => [x.type, x.value]));
    return `${p.hour}:${p.minute} ${p.dayPeriod.toLowerCase()}`;
  };
  const dateTime = (t) => new Intl.DateTimeFormat('es-MX', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(t).replace('.', '') + ', ' + hour(t);
  const maskPhone = (p) => '••• ••• ' + String(p).slice(-4);
  const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const HELP = 'Para pedir, comenta en la publicación o el live: QUIERO #código, o QUIERO 2 #código para dos piezas.';
  const TXDEF = {
    saludo: '¡Hola {nombre}! Soy el asistente de la tienda.',
    sin_venta: 'Ahorita no hay una venta abierta. Solo tomo pedidos mientras la tienda tiene una venta abierta; si necesitas algo, escríbele directamente a la tienda.',
    pedir_direccion: '📦 ¿A dónde te enviamos tu pedido?',
    pedir_celular: '📱 Escribe tu celular de 10 dígitos, por ejemplo 971 123 4567. Ahí te llega el cobro CoDi, en la app de tu banco.',
    cobro_enviado: 'En cuanto se confirme, te aviso aquí con la evidencia del pago.',
    pago_confirmado: '✅ ¡Ya quedó! Tu pago se confirmó.',
    plazo_vencido: '⌛ Se venció tu plazo de pago y tus piezas se liberaron. Si aún las quieres, vuelve a pedirlas mientras la venta siga abierta.',
    cancelado: 'Tu apartado fue cancelado por la tienda.',
  };
  let FIELDS = [];
  let TX = {};
  const tx = (k) => TX[k] || TXDEF[k];
  const greet = (name) => {
    const first = String(name || '').trim().split(/\s+/)[0] || '';
    return tx('saludo').replace(/\s?\{nombre\}/g, (m) => (first ? (m.startsWith(' ') ? ' ' : '') + first : ''));
  };

  const SIMS = [
    { key: 'sim:live', kind: 'sim', place: 'live', type: 'live', title: 'Live de la tienda en el simulador', thumb: '/live-escena.svg', url: '/simulador', sim: true, created: 0, live: false },
    { key: 'sim:reel', kind: 'sim', place: 'reel', type: 'reel', title: 'Reel de la tienda en el simulador', thumb: '/reel-escena.svg', url: '/simulador', sim: true, created: 0, live: false },
    { key: 'sim:post', kind: 'sim', place: 'post', type: 'post', title: 'Publicación de la tienda en el simulador', thumb: '/post-foto.svg', url: '/simulador', sim: true, created: 0, live: false },
  ];
  const RULES = { quick_hold_min: 10, threshold_type: 'pieces', threshold_value: 3, max_unpaid: 10, score_priority: 1, waitlist_priority: 1, notify_cancel: 1, score_min_level: 'frecuente', pay_window_min: 120 };

  let paused = false;
  let chargesMade = 0;
  let cancelLimit = 10;
  const catalog = [];
  const ventas = [];
  const people = [];
  const waitlist = [];
  const log = [];
  const timers = [];
  let seq = 0;
  let vseq = 0;
  let me = null;

  // Ventas: cada una con su lugar, reglas y productos (#código propio).
  const V = (id) => ventas.find((v) => v.id === +id);
  const openVs = () => ventas.filter((v) => v.status === 'live' && !v.archived);
  const spot = (v) => (v.scope === 'page' ? 'page' : v.tgt ? v.tgt.key : v.scope === 'next_live' ? 'next_live' : null);
  const accepts = (v, place) => v.scope === 'page' || (!!v.tgt && v.tgt.place === place);
  const route = (place) => openVs().find((v) => v.scope !== 'page' && accepts(v, place)) || openVs().find((v) => v.scope === 'page') || null;
  const direct = () => openVs().find((v) => v.scope === 'page') || (openVs().length === 1 ? openVs()[0] : null);
  const waitingV = () => openVs().find((v) => v.scope === 'next_live' && !v.tgt);
  const shownV = () => ventas.filter((v) => !v.archived).sort((a, b) => b.id - a.id)[0] || null;

  const K = (vid, code) => `${vid}:${code}`;
  const itemOf = (key) => {
    const [vid, code] = String(key).split(':').map(Number);
    const v = V(vid);
    const it = v && v.items.find((i) => i.code === code);
    return it ? { v, it } : null;
  };
  const count = (field, key) => people.reduce((s, p) => s + (p[field][key] || 0), 0);
  const avail = (key) => {
    const x = itemOf(key);
    return x && !x.it.inactive ? Math.max(0, x.it.stock - count('held', key) - count('sold', key)) : 0;
  };
  const linesOf = (p, vid = null, field = 'held') => Object.entries(p[field]).filter(([k, q]) => q > 0 && (vid == null || +k.split(':')[0] === +vid)).map(([k, qty]) => {
    const x = itemOf(k);
    return x ? { key: k, vid: x.v.id, code: x.it.code, name: x.it.name, price: x.it.price, qty } : null;
  }).filter(Boolean);
  const totalOf = (p, vid) => linesOf(p, vid).reduce((s, l) => s + l.qty * l.price, 0);
  const piecesOf = (p, vid) => linesOf(p, vid).reduce((s, l) => s + l.qty, 0);
  const vidsOf = (p) => [...new Set(linesOf(p).map((l) => l.vid))];
  const linesText = (ls) => ls.map((l) => `• #${l.code} ${l.name} x${l.qty} — ${money(l.qty * l.price)}`).join('\n');
  const ord = (p, vid) => (p.ord[vid] ||= { tier: 'quick', quickUntil: 0 });
  const thresholdText = (r) => {
    const v = r.threshold_value;
    if (r.threshold_type === 'amount') return `${money(v)} o más en total`;
    if (r.threshold_type === 'items') return `${v} productos distintos o más`;
    return `${v} piezas o más`;
  };
  const metric = (p, v) => (v.rules.threshold_type === 'amount' ? totalOf(p, v.id) : v.rules.threshold_type === 'items' ? linesOf(p, v.id).length : piecesOf(p, v.id));
  const frequent = (p, v) => p.vip || (!!v.rules.score_priority && (v.rules.score_min_level === 'vip' ? p.vip : p.level !== 'nuevo'));
  const isPriority = (p, v) => frequent(p, v) || Number(v.rules.quick_hold_min) === 0 || metric(p, v) >= v.rules.threshold_value;
  const closeAt = (v) => v.closedAt + v.rules.pay_window_min * MIN;
  const deadline = (p, vid) => {
    const v = V(vid);
    const o = ord(p, vid);
    let d = o.tier === 'quick' ? o.quickUntil : Infinity;
    if (v && v.status === 'closed') d = Math.min(d, closeAt(v));
    return d;
  };
  const ruleLine = (p, vid) => {
    const v = V(vid);
    if (v.status === 'closed') return `Tienes hasta las ${hour(deadline(p, vid))} para pagar.`;
    if (ord(p, vid).tier === 'priority') return frequent(p, v) ? 'Por ser cliente frecuente, te guardamos tu pedido hasta el cierre de la venta.' : 'Te guardamos tu pedido hasta el cierre de la venta.';
    return `Apartado hasta las ${hour(ord(p, vid).quickUntil)}. Si llevas ${thresholdText(v.rules)}, te lo guardamos hasta el cierre de la venta.`;
  };
  const canPay = (p) => !p.charge && totalOf(p) > 0 && p.status === 'normal';
  const btns = (p) => (canPay(p) ? [PAY, SUMMARY, CANCEL] : [SUMMARY]);
  const bot = (m) => onMsg({ dir: 'bot', ...m });
  const user = (text) => onMsg({ dir: 'user', text });
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  function note(type, text) {
    log.unshift({ t: Date.now(), type, text });
    if (log.length > 80) log.pop();
  }
  const changed = () => {
    onLive();
    if (onSeller) onSeller();
  };

  function person(name, opts = {}) {
    const p = { id: ++seq, name, me: !!opts.me, level: opts.level || 'nuevo', vip: false, status: 'normal', held: {}, sold: {}, ord: {}, charge: null, charges: 0, expired: 0, cancels: 0, addr: '', phone: opts.phone || '', paid: [], prior: opts.prior || 0 };
    people.push(p);
    return p;
  }

  function newVenta(title, rules, scope = 'page', tgt = null, status = 'draft', link = true) {
    const v = { id: ++vseq, title: String(title || 'Venta de hoy').slice(0, 80), status, closedAt: 0, archived: false, rules: { ...RULES, ...rules }, scope, tgt, items: [] };
    if (link) catalog.filter((c) => !c.removed).forEach((c) => v.items.push({ code: v.items.length + 1, pid: c.pid, name: c.name, price: c.price, stock: c.stock, inactive: false }));
    ventas.push(v);
    return v;
  }

  async function seed() {
    let s = {};
    try {
      s = await (await fetch('/api/public/live')).json();
    } catch {
      /* sin conexión: catálogo vacío */
    }
    for (const i of s.items || []) catalog.push({ pid: i.code, name: i.name, price: i.price, stock: i.available });
    const v = newVenta((s.live && s.live.title) || 'Venta de demostración', s.rules || {}, 'page', null, 'live', false);
    for (const c of catalog) v.items.push({ code: c.pid, pid: c.pid, name: c.name, price: c.price, stock: c.stock, inactive: false });
  }

  function hold(p, v, code, qty) {
    const key = K(v.id, code);
    const it = itemOf(key).it;
    const room = Math.max(0, v.rules.max_unpaid - piecesOf(p, v.id));
    if (!room) return { error: 'max' };
    let ask = qty;
    let capped = false;
    if (ask > room) {
      ask = room;
      capped = true;
    }
    const got = Math.min(ask, avail(key));
    const wait = ask - got;
    const o = ord(p, v.id);
    if (got > 0) {
      if (!piecesOf(p, v.id)) {
        o.tier = 'quick';
        o.quickUntil = Date.now() + v.rules.quick_hold_min * MIN;
      }
      p.held[key] = (p.held[key] || 0) + got;
      note('apartado', `${p.name} apartó #${code} ${it.name} x${got} · ${v.title}`);
    }
    if (wait > 0) {
      waitlist.push({ pid: p.id, key, qty: wait, at: Date.now() });
      note('espera', `${p.name} quedó en espera de #${code} x${wait} · ${v.title}`);
    }
    let upgraded = false;
    if (got > 0 && o.tier === 'quick' && isPriority(p, v)) {
      o.tier = 'priority';
      upgraded = true;
    }
    return { it, got, wait, capped, upgraded };
  }

  function holdReply(p, v, code, qty) {
    if (!v || v.status !== 'live') return { text: tx('sin_venta') };
    const x = itemOf(K(v.id, code));
    if (!x || x.it.inactive) return { text: `No encontré el #${code}. En esta venta van: ${v.items.filter((i) => !i.inactive).map((i) => '#' + i.code).join(', ') || 'ninguno todavía'}.`, buttons: [SUMMARY] };
    const r = hold(p, v, code, qty);
    if (r.error === 'max') return { text: `Llegaste al máximo de ${v.rules.max_unpaid} piezas apartadas sin pagar. Paga tu pedido para seguir apartando.`, buttons: [SUMMARY] };
    const out = [];
    if (r.got > 0) {
      out.push(`✅ Apartado: ${r.it.name} (#${code}) x${r.got} — ${money(r.got * r.it.price)}`);
      if (r.wait > 0) out.push(`Del #${code} ya no quedaban más; te anoté ${r.wait} en lista de espera.`);
    } else out.push(`😕 Se agotó el #${code} (${r.it.name}). Te anoté en la lista de espera; si se libera, te aviso.`);
    if (r.capped) out.push('Ajustamos la cantidad al máximo de piezas sin pagar.');
    if (r.upgraded) out.push('🎉 Con eso, te guardamos tu pedido hasta el cierre de la venta.');
    changed();
    if (r.got > 0) {
      out.push(`Llevas ${money(totalOf(p, v.id))} en este pedido.${r.upgraded ? '' : ' ' + ruleLine(p, v.id)}`);
      return { text: out.join('\n'), buttons: btns(p) };
    }
    return { text: out.join('\n'), buttons: [SUMMARY] };
  }

  function release(p, why, vid = null) {
    const keys = linesOf(p, vid).map((l) => l.key);
    for (const k of keys) delete p.held[k];
    for (const id of vid == null ? Object.keys(p.ord) : [vid]) if (p.ord[id]) p.ord[id].tier = 'quick';
    if (why === 'vencido') p.expired += 1;
    note(why === 'vencido' ? 'vencido' : 'cancelado', why === 'vencido' ? `Venció el apartado de ${p.name}` : why === 'cliente' ? `${p.name} canceló su pedido` : `La tienda canceló el pedido de ${p.name}`);
    for (const k of keys) processWaitlist(k);
    changed();
  }

  function processWaitlist(key) {
    const x = itemOf(key);
    if (!x) return;
    for (const w of waitlist) {
      if (w.key !== key || w.qty <= 0) continue;
      const p = people.find((y) => y.id === w.pid);
      if (!p || p.status === 'blocked' || p.status === 'deleted') continue;
      const n = Math.min(w.qty, avail(key));
      if (!n) break;
      const o = ord(p, x.v.id);
      if (!piecesOf(p, x.v.id)) {
        o.tier = 'quick';
        o.quickUntil = Date.now() + x.v.rules.quick_hold_min * MIN;
      }
      p.held[key] = (p.held[key] || 0) + n;
      w.qty -= n;
      if (o.tier === 'quick' && isPriority(p, x.v)) o.tier = 'priority';
      note('espera', `Se liberó #${x.it.code} y pasó a ${p.name} (x${n})`);
      if (p.me) bot({ text: `🎉 Se liberó el #${x.it.code} (${x.it.name}) y ya es tuyo: x${n}. ${ruleLine(p, x.v.id)}`, buttons: btns(p) });
    }
  }

  function summary(p) {
    if (!totalOf(p)) return { text: 'Aún no tienes piezas apartadas. ' + HELP };
    const parts = [];
    for (const vid of vidsOf(p)) {
      parts.push(`${linesText(linesOf(p, vid))}\nTotal: ${money(totalOf(p, vid))}`);
      parts.push(p.charge && p.charge.vid === vid ? `Tienes un cobro activo hasta las ${hour(p.charge.expires)}. Revisa la app de tu banco.` : ruleLine(p, vid));
    }
    return { text: '🧾 Tu pedido\n' + parts.join('\n\n'), buttons: btns(p) };
  }

  let payStep = {};
  let conv = null;
  const payVid = (p) => vidsOf(p).sort((a, b) => deadline(p, a) - deadline(p, b))[0];
  function proceedPay() {
    if (!totalOf(me)) {
      conv = null;
      return { text: 'No tienes piezas apartadas por pagar. ' + HELP };
    }
    if (!me.addr) {
      conv = 'addr';
      return { text: `${tx('pedir_direccion')}\nEscribe tu dirección en este formato, separando con comas:\n${VA.FORMAT}\n\nEjemplo: ${VA.SAMPLE}\n\nO escribe "recojo en tienda".\n\nEn el modo general nada de esto se guarda: puedes inventar los datos.` };
    }
    if (!payStep.addrOk) {
      conv = 'addrConfirm';
      return { text: `¿Te lo enviamos a: ${me.addr}?`, quick: [{ title: 'Sí', payload: 'ADDR_OK' }, { title: 'Cambiar', payload: 'ADDR_CHANGE' }] };
    }
    if (!me.phone) {
      conv = 'phone';
      return { text: tx('pedir_celular') };
    }
    if (!payStep.phoneOk) {
      conv = 'phoneConfirm';
      return { text: `¿Te enviamos el cobro al celular ${maskPhone(me.phone)}?`, quick: [{ title: 'Sí', payload: 'PHONE_OK' }, { title: 'Cambiar', payload: 'PHONE_CHANGE' }] };
    }
    conv = null;
    const vid = payVid(me);
    me.charges += 1;
    chargesMade += 1;
    me.charge = { id: ++seq, vid, amount: totalOf(me, vid), expires: Date.now() + 10 * MIN };
    note('cobro', `Cobro CoDi simulado a ${me.name} por ${money(me.charge.amount)}`);
    changed();
    return {
      text: `📲 Modo general de la demo: simulamos un cobro CoDi por ${money(me.charge.amount)} (celular ${maskPhone(me.phone)}). Acéptalo en la tarjeta de banco simulado antes de las ${hour(me.charge.expires)}.\n${tx('cobro_enviado')}`,
      bankAccept: me.charge.id,
    };
  }

  function startPay() {
    if (me.status === 'blocked') return null;
    if (me.status === 'suspect') return { text: 'No pudimos generar más cobros para este pedido; contacta a la tienda.' };
    if (paused) return { text: 'Los cobros están pausados por la tienda en este momento. Tu apartado sigue vigente.' };
    if (me.charge) return { text: `Ya tienes un cobro activo hasta las ${hour(me.charge.expires)}. Revisa la app de tu banco y acéptalo ahí.` };
    if (totalOf(me) && me.charges >= 3) return { text: 'No pudimos generar más cobros para este pedido; contacta a la tienda.' };
    payStep = {};
    return proceedPay();
  }

  function parseWant(text) {
    const m = norm(text).match(/^quiero\s+(?:(\d{1,3})\s+)?#(\d{1,4})$/);
    return m ? { qty: +(m[1] || 1), code: +m[2] } : null;
  }

  function askCancel() {
    if (!piecesOf(me)) return { text: 'No tienes un pedido abierto para cancelar.', buttons: [SUMMARY] };
    if (me.charge) return { text: 'Tienes un cobro en curso. Si no lo pagas, tu pedido se libera solo cuando venza.', buttons: [SUMMARY] };
    const n = piecesOf(me);
    conv = 'cancelConfirm';
    return { text: `¿Seguro que quieres cancelar tu pedido? ${n === 1 ? 'Se libera 1 pieza' : `Se liberan ${n} piezas`} para alguien más.`, quick: [{ title: 'Sí, cancelar', payload: 'CANCEL_YES' }, { title: 'No, lo conservo', payload: 'CANCEL_NO' }] };
  }

  function doCancel() {
    conv = null;
    if (!piecesOf(me) || me.charge) return askCancel();
    release(me, 'cliente');
    me.cancels += 1;
    if (me.cancels >= cancelLimit && me.status === 'normal') {
      me.status = 'suspect';
      note('sospechoso', `${me.name} pasó a sospechoso: canceló ${cancelLimit} o más pedidos`);
    }
    changed();
    return { text: 'Listo, cancelé tu pedido y liberé las piezas.' };
  }

  function handleText(text) {
    if (me.status === 'blocked') return null;
    if (conv === 'cancelConfirm') {
      if (/^(si|sí)\b/.test(norm(text))) return doCancel();
      conv = null;
      if (/^no\b/.test(norm(text))) return { text: 'Perfecto, tu pedido sigue apartado.', buttons: btns(me) };
    }
    if (conv === 'addr') {
      const a = VA.address(text.slice(0, 300));
      if (!a.ok) return { text: a.error };
      me.addr = a.value;
      payStep.addrOk = true;
      return proceedPay();
    }
    if (conv === 'phone') {
      const ph = VA.phone(text);
      if (!ph.ok) return { text: ph.error };
      me.phone = ph.value;
      payStep.phoneOk = true;
      return proceedPay();
    }
    if ((conv === 'addrConfirm' || conv === 'phoneConfirm') && /^(si|ok|va|correcto)\b/.test(norm(text))) return postbackReply(conv === 'addrConfirm' ? 'ADDR_OK' : 'PHONE_OK');
    const w = parseWant(text);
    if (w) {
      const v = direct();
      if (!v && openVs().length) return { text: 'Para pedir, comenta QUIERO #código en la publicación de la venta y te respondo aquí.', buttons: [SUMMARY] };
      return holdReply(me, v, w.code, w.qty);
    }
    const t = norm(text);
    if (/\b(resumen|pedido|mi pedido|carrito)\b/.test(t)) return summary(me);
    if (/^cancelar( (mi )?pedido)?$/.test(t)) return askCancel();
    if (/\b(pagar|pago|cobro|cobrar)\b/.test(t)) return startPay();
    if (!openVs().length) return { text: `${greet(me.name)} ${tx('sin_venta')}`, buttons: [SUMMARY] };
    return { text: `${greet(me.name)} ${HELP}`, buttons: [SUMMARY] };
  }

  function postbackReply(p) {
    if (me.status === 'blocked') return null;
    if (p === 'PAGAR') return startPay();
    if (p === 'RESUMEN') return summary(me);
    if (p === 'CANCELAR') return askCancel();
    if (p === 'CANCEL_YES') return doCancel();
    if (p === 'CANCEL_NO') {
      conv = null;
      return { text: 'Perfecto, tu pedido sigue apartado.', buttons: btns(me) };
    }
    if (p === 'ADDR_OK') {
      payStep.addrOk = true;
      return proceedPay();
    }
    if (p === 'PHONE_OK') {
      payStep.phoneOk = true;
      return proceedPay();
    }
    if (p === 'ADDR_CHANGE') {
      conv = 'addr';
      me.addr = '';
      return { text: `Escribe la nueva dirección con el formato:\n${VA.FORMAT}\n\nO escribe "recojo en tienda".` };
    }
    if (p === 'PHONE_CHANGE') {
      conv = 'phone';
      me.phone = '';
      return { text: 'Escribe tu celular de 10 dígitos, por ejemplo 971 123 4567.' };
    }
    return null;
  }

  function settle(p, vid, amount) {
    const v = V(vid);
    const ls = linesOf(p, vid);
    for (const l of ls) {
      p.sold[l.key] = (p.sold[l.key] || 0) + l.qty;
      delete p.held[l.key];
    }
    const t = Date.now();
    const pay = { vid, lname: v ? v.title : '', lines: ls, amount, at: t, tracking: 'SIM' + String(t).slice(-7) };
    p.paid.unshift(pay);
    p.charge = null;
    p.charges = 0;
    if (p.ord[vid]) p.ord[vid].tier = 'quick';
    note('pagado', `${p.name} pagó ${money(amount)} · rastreo ${pay.tracking}`);
    changed();
    return pay;
  }

  function sweep() {
    const t = Date.now();
    for (const p of people) {
      if (p.charge && t > p.charge.expires + MIN) {
        p.charge = null;
        note('vencido', `Venció el cobro de ${p.name}`);
        if (p.charges >= 3) {
          p.status = 'suspect';
          note('sospechoso', `${p.name} pasó a sospechoso (3 cobros vencidos)`);
          if (p.me) bot({ text: 'No pudimos generar más cobros para este pedido; contacta a la tienda.' });
        } else if (p.me) {
          const vid = payVid(p);
          const d = vid ? deadline(p, vid) : Infinity;
          bot({ text: `Tu cobro venció sin pago. Aún tienes tu pedido apartado ${Number.isFinite(d) ? 'hasta las ' + hour(d) : 'hasta el cierre de la venta'}. Toca Pagar para generar otro.`, buttons: btns(p) });
        }
        changed();
      }
      if (p.charge) continue;
      for (const vid of vidsOf(p)) {
        if (t <= deadline(p, vid)) continue;
        release(p, 'vencido', vid);
        if (p.me) bot({ text: tx('plazo_vencido') });
      }
    }
  }

  // Otros clientes, para ver competencia por las piezas y el panel con movimiento.
  function crowd() {
    const mk = {};
    const fake = {
      mari: () => { const p = person('Mari', { level: 'frecuente', phone: '9510000000', prior: 4 }); p.addr = 'Recojo en tienda'; return p; },
      luis: () => { const p = person('Luis', { phone: '9710000000' }); p.addr = 'Av. Hidalgo 45, Col. Centro, C.P. 70000, Juchitán de Zaragoza, Oaxaca'; return p; },
      coco: () => { const p = person('Coco', { phone: '9580000000' }); p.addr = 'Calle 5 de Mayo 8, Col. Guichivere, C.P. 70760, Santo Domingo Tehuantepec, Oaxaca'; return p; },
    };
    const who = (k) => (mk[k] ||= fake[k]());
    const anyPlace = () => ['live', 'reel', 'post'][Math.floor(Math.random() * 3)];
    const say = (p, text, code, qty) => {
      if (!openVs().length || p.status === 'deleted') return;
      const place = anyPlace();
      const v = route(place);
      if (code && (!v || !itemOf(K(v.id, code)))) return;
      onComment({ name: p.name, text, place });
      if (code) {
        hold(p, v, code, qty);
        changed();
      }
    };
    later(() => say(who('luis'), '¡qué bonitas!'), 1200);
    later(() => say(who('mari'), 'QUIERO #5', 5, 1), 7000);
    later(() => say(who('coco'), '¿hacen envíos a Tehuantepec?'), 14000);
    later(() => say(who('luis'), 'QUIERO 2 #4', 4, 2), 22000);
    later(() => say(who('coco'), 'QUIERO #6', 6, 1), 40000);
    later(() => say(who('mari'), 'me encanta el rebozo'), 52000);
    later(() => {
      const luis = who('luis');
      const vid = payVid(luis);
      if (vid && luis.status === 'normal') settle(luis, vid, totalOf(luis, vid));
    }, 60000);
    const names = ['Lupita', 'Rosa', 'Beto', 'Dani', 'Sofi', 'Toño', 'Isa', 'Paty', 'Fer', 'Male', 'Chuy', 'Nayeli'];
    const made = {};
    const mkBot = (n) => {
      if (made[n]) return made[n];
      const p = person(n, { phone: '97100000' + String(10 + Math.floor(Math.random() * 89)) });
      p.addr = ['Recojo en tienda', 'Calle Hidalgo 14, Col. Centro, C.P. 70110, Ixtepec, Oaxaca', 'Av. Juárez 220, Col. Cheguigo, C.P. 70000, Juchitán de Zaragoza, Oaxaca'][Math.floor(Math.random() * 3)];
      return (made[n] = p);
    };
    let last = [];
    const randomOrder = () => {
      const place = anyPlace();
      const v = route(place);
      const ready = names.filter((n) => !last.includes(n) && (!made[n] || (!piecesOf(made[n]) && !made[n].charge && made[n].status === 'normal')));
      const codes = v ? v.items.filter((i) => avail(K(v.id, i.code)) >= 2).map((i) => i.code) : [];
      if (v && ready.length && codes.length) {
        const p = mkBot(ready[Math.floor(Math.random() * ready.length)]);
        const code = codes[Math.floor(Math.random() * codes.length)];
        const qty = avail(K(v.id, code)) >= 5 && Math.random() < 0.3 ? 2 : 1;
        last = [p.name, ...last].slice(0, 4);
        onComment({ name: p.name, text: qty > 1 ? `QUIERO ${qty} #${code}` : Math.random() < 0.5 ? `QUIERO #${code}` : `quiero #${code}`, place });
        hold(p, v, code, qty);
        changed();
        if (Math.random() < 0.65) later(() => { if (piecesOf(p, v.id) && p.status === 'normal' && !p.charge) settle(p, v.id, totalOf(p, v.id)); }, 20000 + Math.random() * 45000);
      }
      later(randomOrder, 15000 + Math.random() * 35000);
    };
    later(randomOrder, 30000 + Math.random() * 15000);
  }

  // Responde como /api/panel/* del servidor, pero con los datos de este navegador.
  const fail = (m) => { throw new Error(m); };
  const pinned = (v) => `🛍️ Para pedir comenta: QUIERO #código\nEjemplo: QUIERO #3, o QUIERO 2 #3 para dos piezas\nTe respondemos por Messenger con tu pedido y tu pago. Solo tomamos pedidos mientras la venta esté abierta.\n¿No te respondimos? Escríbenos a m.me/genérico con el mismo formato.\n\n${v.items.filter((i) => !i.inactive).map((i) => `#${i.code} ${i.name} $${i.price}`).join('\n')}`;
  const csim = (p) => (p.me ? 'general' : 'bot');
  const conflict = (v, scope = v.scope, tgt = v.tgt) => {
    const mine = spot({ scope, tgt });
    const other = mine && openVs().find((o) => o.id !== v.id && spot(o) === mine);
    if (!other) return null;
    return mine === 'page' ? 'Ya hay otra venta abierta en toda tu página.' : mine === 'next_live' ? 'Ya hay otra venta esperando tu próximo live.' : `Esa publicación ya tiene una venta abierta: "${other.title}". Ciérrala o muévela antes.`;
  };
  function setStock(key, stock) {
    const x = itemOf(key) || fail('Ese producto ya no existe.');
    const n = Math.max(0, Math.round(+stock || 0));
    if (n < count('held', key) + count('sold', key)) fail('El stock no puede ser menor a las piezas apartadas y pagadas.');
    const before = x.it.stock;
    x.it.stock = n;
    if (n !== before) note('stock', `Stock de #${x.it.code} (${x.v.title}): ${n}`);
    if (n > before) processWaitlist(key);
  }
  const ventaOut = (v) => ({
    id: v.id, title: v.title, status: v.status, closed_at: v.closedAt || null, archived: v.archived ? 1 : 0, ...v.rules, scope: v.scope, target: v.tgt,
    items: v.items.map((i) => {
      const key = K(v.id, i.code);
      return { id: `${v.id}-${i.code}`, code: i.code, name: i.name, price: i.price, stock: i.stock, held: count('held', key), sold: count('sold', key), active: i.inactive ? 0 : 1, available: avail(key) };
    }),
    pinned: pinned(v),
  });
  function overview() {
    const shown = ventas.filter((v) => !v.archived).sort((a, b) => ({ live: 0, draft: 1, closed: 2 }[a.status] - { live: 0, draft: 1, closed: 2 }[b.status]) || b.id - a.id);
    return {
      live: shown[0] ? ventaOut(shown[0]) : null,
      ventas: shown.map(ventaOut),
      products: catalog.filter((c) => !c.removed).map((c) => ({ id: c.pid, name: c.name, price: c.price, stock: c.stock })),
      settings: { charges_enabled: !paused, cancel_limit: cancelLimit },
      botTexts: FIELDS.map((f) => ({ ...f, value: tx(f.key) })),
      mode: { mock: true, messenger: false, maxAmount: 0, demo: true, local: true },
      counters: { chargesToday: chargesMade, dailyCap: 0 },
      warnings: [],
      role: 'local',
    };
  }
  function orders() {
    const pending = [];
    for (const p of people) {
      for (const vid of vidsOf(p)) {
        const v = V(vid);
        const d = deadline(p, vid);
        pending.push({
          id: `${p.id}-${vid}`, client_id: p.id, cname: p.name, csim: csim(p), cstatus: p.status === 'deleted' ? 'normal' : p.status, tier: ord(p, vid).tier, lname: v.title,
          deadline: Number.isFinite(d) ? d : 0, charge: p.charge && p.charge.vid === vid ? { expires_at: p.charge.expires } : null, cancel_pending: 0,
          lines: linesOf(p, vid).map((l) => ({ ...l, id: `${p.id}-${l.key.replace(':', '-')}` })), total: totalOf(p, vid), charges_count: p.charges,
        });
      }
    }
    const paid = [];
    for (const p of people) p.paid.forEach((x, k) => paid.push({
      id: `${p.id}-${k}`, client_id: p.id, cname: p.name, cphone: p.phone ? maskPhone(p.phone) : '', csim: csim(p), address: p.addr, paid_at: x.at, flagged: 0, lname: x.lname,
      lines: x.lines, total: x.amount, charge: { amount: x.amount, tracking_key: x.tracking, simulated: 1 },
    }));
    paid.sort((a, b) => b.paid_at - a.paid_at);
    return { paid, pending };
  }
  function clientsList() {
    return people.filter((p) => p.status !== 'deleted').map((p) => {
      const paidN = p.paid.length + p.prior;
      const value = Math.max(0, paidN * 10 - p.expired * 15 - p.cancels * 10);
      return { id: p.id, name: p.name, channel: 'sim', mode: csim(p), vip: p.vip ? 1 : 0, status: p.status, score: { level: p.vip ? 'vip' : p.level, value, paid: paidN, expired: p.expired, byClient: p.cancels } };
    });
  }
  function setScope(v, sc, key) {
    if (!['page', 'post', 'next_live'].includes(sc)) fail('Opción no válida');
    const t = sc === 'post' ? SIMS.find((x) => x.key === key) : null;
    if (sc === 'post' && !t) fail('Elige una publicación de la lista.');
    if (v.status === 'live') {
      const c = conflict(v, sc, t);
      if (c) fail(c);
    }
    v.scope = sc;
    v.tgt = t;
    note('venta', `${v.title}: ${sc === 'page' ? 'aplica en toda la página' : sc === 'next_live' ? 'aplica en el próximo live' : 'aplica solo en ' + t.title}`);
  }
  function setRules(v, body) {
    const r = {};
    for (const k of Object.keys(RULES)) if (body[k] !== undefined && body[k] !== '') r[k] = k === 'threshold_type' || k === 'score_min_level' ? body[k] : Number(body[k]);
    v.rules = { ...v.rules, ...r };
    for (const p of people) if (piecesOf(p, v.id) && ord(p, v.id).tier === 'quick' && isPriority(p, v)) ord(p, v.id).tier = 'priority';
  }
  function closeVenta(v) {
    if (v.status !== 'live') return;
    v.status = 'closed';
    v.closedAt = Date.now();
    note('live', `${v.title} cerrada; plazo de pago hasta las ${hour(closeAt(v))}`);
    if (me && piecesOf(me, v.id)) {
      const s = summary(me);
      bot({ ...s, text: '📺 Terminó la venta. ' + s.text + '\n\nYa no tomo pedidos nuevos en esa venta: solo te ayudo a pagar lo que apartaste.' });
    }
  }
  const who = (id) => people.find((x) => x.id === +id) || fail('Ese cliente ya no existe.');
  async function panelApi(method, path, body = {}) {
    const seg = path.split('/');
    const r = (() => {
      if (method === 'GET' && path === 'overview') return overview();
      if (method === 'GET' && path === 'orders') return orders();
      if (method === 'GET' && path === 'clients') return clientsList();
      if (method === 'GET' && path === 'posts') return { posts: SIMS, fb: false };
      if (path === 'posts/resolve') fail('En el modo general solo puedes elegir las publicaciones del simulador.');
      if (method === 'GET' && path === 'audit') return log.map((l, k) => ({ id: k, type: l.type, detail: l.text, created_at: l.t, cname: null }));
      if (method === 'POST' && path === 'settings') {
        if (body.charges_enabled !== undefined && body.charges_enabled === paused) {
          paused = !paused;
          note('cobros', paused ? 'Cobros pausados (interruptor de emergencia)' : 'Cobros reactivados');
        }
        if (body.cancel_limit !== undefined) {
          const n = Math.round(+body.cancel_limit);
          if (!(n >= 1 && n <= 100)) fail('El límite debe ser un número del 1 al 100.');
          cancelLimit = n;
          note('ajuste', `Cancelaciones para marcar sospechoso: ${n}`);
        }
        if (body.bot_texts) {
          TX = {};
          for (const f of FIELDS) {
            const v = String(body.bot_texts[f.key] ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 300);
            if (v) TX[f.key] = v;
          }
          note('mensajes', 'Se editaron los mensajes del bot');
        }
        return { ok: true };
      }
      if (method === 'POST' && path === 'lives') {
        const v = newVenta(body.title, {}, 'page', null, 'draft', body.linkAll !== false);
        setRules(v, body);
        setScope(v, body.scope || 'page', body.key);
        note('live', `Venta creada: ${v.title}`);
        return { ok: true, id: v.id };
      }
      if (seg[0] === 'lives') {
        const v = V(seg[1]) || fail('Esa venta ya no existe.');
        if (seg[2] === 'scope') return setScope(v, body.scope, body.key), { ok: true };
        if (seg[2] === 'start') {
          const c = conflict(v);
          if (c) fail(c);
          v.status = 'live';
          v.closedAt = 0;
          note('live', `${v.title} abierta`);
          return { ok: true };
        }
        if (seg[2] === 'close') return closeVenta(v), { ok: true };
        if (seg[2] === 'archive') return (v.archived = true), note('live', `${v.title} archivada`), { ok: true };
        if (seg[2] === 'items') {
          const c = catalog.find((x) => x.pid === +body.productId) || fail('Producto no encontrado');
          const code = Math.max(0, ...v.items.map((i) => i.code)) + 1;
          v.items.push({ code, pid: c.pid, name: c.name, price: c.price, stock: body.stock !== '' && body.stock != null ? Math.max(0, Math.round(+body.stock)) : c.stock, inactive: false });
          note('catalogo', `#${code} ${c.name} se agregó a ${v.title}`);
          return { code };
        }
        if (method === 'PATCH') {
          if (body.title) v.title = String(body.title).slice(0, 80);
          setRules(v, body);
          note('reglas', `Reglas de ${v.title} actualizadas`);
          return { ok: true };
        }
      }
      if (seg[0] === 'items' && method === 'PATCH') {
        const [vid, code] = seg[1].split('-').map(Number);
        const key = K(vid, code);
        const x = itemOf(key) || fail('Ese producto ya no existe.');
        if (body.stock !== undefined) setStock(key, body.stock);
        if (body.active !== undefined) x.it.inactive = !body.active;
        return { ok: true };
      }
      if (seg[0] === 'products') {
        if (method === 'POST') {
          const price = Math.round(+body.price * 100) / 100;
          if (!String(body.name || '').trim() || !(price > 0)) fail('Nombre y precio son obligatorios.');
          const pid = Math.max(0, ...catalog.map((c) => c.pid)) + 1;
          catalog.push({ pid, name: String(body.name).trim().slice(0, 80), price, stock: Math.max(0, Math.round(+body.stock || 0)) });
          note('catalogo', `Producto agregado al catálogo: ${body.name}`);
          return { ok: true };
        }
        const c = catalog.find((x) => x.pid === +seg[1]) || fail('Ese producto ya no existe.');
        if (method === 'DELETE') {
          c.removed = true;
          note('catalogo', `Producto quitado del catálogo: ${c.name}`);
          return { ok: true };
        }
        if (method === 'PATCH') {
          const price = Math.round(+body.price * 100) / 100;
          c.name = String(body.name || '').trim().slice(0, 80) || c.name;
          if (price > 0) c.price = price;
          if (body.stock !== undefined && body.stock !== '') c.stock = Math.max(0, Math.round(+body.stock));
          return { ok: true };
        }
      }
      if (seg[0] === 'orders' && seg[2] === 'cancel') {
        const [pid, vid] = seg[1].split('-').map(Number);
        const p = who(pid);
        if (!piecesOf(p, vid)) fail('Ese pedido ya no tiene piezas apartadas.');
        if (p.charge && p.charge.vid === vid) fail('Este cliente está pagando en este momento. Se puede cancelar cuando venza su cobro.');
        release(p, 'cancelado', vid);
        if (p.me) bot({ text: tx('cancelado') });
        return { ok: true };
      }
      if (seg[0] === 'order-items' && seg[2] === 'cancel') {
        const [pid, vid, code] = seg[1].split('-').map(Number);
        const p = who(pid);
        if (p.charge && p.charge.vid === vid) fail('Este cliente está pagando en este momento.');
        const key = K(vid, code);
        delete p.held[key];
        note('cancelado', `Se quitó #${code} del pedido de ${p.name}`);
        processWaitlist(key);
        return { ok: true };
      }
      if (seg[0] === 'clients') {
        const p = who(seg[1]);
        if (method === 'DELETE') {
          const m = forget(p);
          if (m) fail(m);
          return { ok: true };
        }
        const a = seg[2];
        if (a === 'block' || a === 'unblock') {
          p.status = a === 'block' ? 'blocked' : 'normal';
          note(a === 'block' ? 'bloqueado' : 'desbloqueado', `${p.name} ${a === 'block' ? 'fue bloqueado' : 'fue desbloqueado'}`);
          if (a === 'block' && piecesOf(p) && !p.charge) release(p, 'cancelado');
        } else if (a === 'vip' || a === 'unvip') {
          p.vip = a === 'vip';
          if (p.vip) for (const vid of vidsOf(p)) ord(p, vid).tier = 'priority';
          note('vip', `${p.name} ${p.vip ? 'ahora es VIP' : 'ya no es VIP'}`);
        } else if (a === 'unsuspect') {
          p.status = 'normal';
          p.charges = 0;
          note('desbloqueado', `${p.name} volvió a estado normal`);
        }
        return { ok: true };
      }
      fail('Acción no disponible en el modo general.');
    })();
    if (method !== 'GET') changed();
    return JSON.parse(JSON.stringify(r));
  }

  function forget(p) {
    if (p.status === 'deleted') return '';
    if (p.charge) return 'Tiene un cobro en curso. Espera a que se pague o venza para eliminarlo.';
    if (piecesOf(p)) release(p, 'cancelado');
    for (const w of waitlist) if (w.pid === p.id) w.qty = 0;
    const name = p.name;
    Object.assign(p, { name: 'Cliente eliminado', addr: '', phone: '', vip: false, status: 'deleted' });
    note('eliminado', 'Se eliminaron los datos personales de un cliente; sus pagos quedan sin datos de contacto');
    if (p.me) {
      me = person(name, { me: true });
      payStep = {};
      conv = null;
      bot({ text: 'La tienda eliminó tus datos. Si vuelves a pedir, empezamos de cero como cliente nuevo.' });
    }
    return '';
  }

  function view(v) {
    return {
      live: { id: v.id, title: v.title, status: v.status, pinned: pinned(v), closedAt: v.closedAt ? hour(v.closedAt) : null, scope: v.scope, target: v.tgt },
      items: v.items.filter((i) => !i.inactive).map((i) => {
        const key = K(v.id, i.code);
        return { code: i.code, name: i.name, price: i.price, available: avail(key), mine: me ? me.held[key] || 0 : 0, waiting: me ? waitlist.filter((w) => w.pid === me.id && w.key === key).reduce((s, w) => s + w.qty, 0) : 0 };
      }),
    };
  }

  return {
    async join(name, persona) {
      me = person(name || 'Cliente', { me: true, level: persona === 'frecuente' ? 'frecuente' : 'nuevo', prior: persona === 'frecuente' ? 3 : 0 });
      FIELDS = await fetch('/api/bot-texts').then((r) => (r.ok ? r.json() : [])).catch(() => []);
      TX = Object.fromEntries(FIELDS.map((f) => [f.key, f.value]));
      await seed();
      note('live', 'Venta de demostración abierta');
      timers.push(setInterval(sweep, 4000));
      crowd();
      changed();
      bot({ text: `${greet(me.name)} ${HELP}` });
    },
    state() {
      const byPlace = {};
      for (const pl of ['live', 'reel', 'post']) {
        const v = route(pl);
        byPlace[pl] = v ? view(v) : null;
      }
      const fb = shownV();
      const base = byPlace.live || byPlace.reel || byPlace.post || (fb ? view(fb) : { live: null, items: [] });
      return {
        live: base.live,
        items: base.items,
        byPlace,
        anyOpen: openVs().length > 0,
        fbOpen: false,
        me: { name: me ? me.name : '', level: me ? (me.vip ? 'vip' : me.level) : 'nuevo', status: me ? me.status : 'normal', mode: 'general' },
        mock: true,
      };
    },
    comment(text, place = 'live') {
      onComment({ name: me.name, text, place });
      if (me.status === 'blocked') return;
      const w0 = waitingV();
      if (w0 && place === 'live') {
        w0.tgt = SIMS[0];
        note('venta', `${w0.title} se ligó al live del simulador`);
        changed();
      }
      const v = route(place);
      if (!v && openVs().length) return;
      const w = parseWant(text);
      if (!w) return;
      const reply = holdReply(me, v, w.code, w.qty);
      later(() => bot({ ...reply, fromComment: text }), 350);
    },
    message(text) {
      user(text);
      const reply = handleText(text);
      if (reply) later(() => bot(reply), 300);
    },
    postback(payload, title) {
      user(title || payload);
      const reply = postbackReply(payload);
      if (reply) later(() => bot(reply), 300);
    },
    bankAccept(id) {
      if (!me.charge || me.charge.id !== id) throw new Error('El cobro ya no está vigente');
      const { vid, amount } = me.charge;
      const pay = settle(me, vid, amount);
      const ev = [`Monto: ${money(amount)}`, `Fecha: ${dateTime(pay.at)}`, `Clave de rastreo: ${pay.tracking}`, `Operación: simulada-${id}`];
      later(() => bot({ paid: true, text: `${tx('pago_confirmado')}\n\n${linesText(pay.lines)}\n\nEvidencia del pago (simulada):\n${ev.join('\n')}\n\nEn el modo general este pago es simulado: no se movió dinero ni se guardó ningún dato.`, buttons: [SUMMARY] }), 500);
    },
    panelApi,
  };
};
