// Modo general del simulador: todo ocurre en este navegador, incluido el panel del vendedor.
// No se envía ni se guarda nada en el servidor; solo se lee el catálogo del live.
window.YQLocal = function YQLocal({ onMsg, onLive, onComment, onSeller }) {
  const V = window.YQValidate;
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

  let live = null;
  let statusOverride = null;
  let paused = false;
  let closedAt = 0;
  let archived = false;
  let titleOver = '';
  let chargesMade = 0;
  let cancelLimit = 10;
  let scope = 'page';
  let tgt = null;
  const SIMS = [
    { key: 'sim:live', kind: 'sim', place: 'live', type: 'live', title: 'Live de la tienda en el simulador', thumb: '/live-escena.svg', url: '/simulador', sim: true, created: 0, live: false },
    { key: 'sim:reel', kind: 'sim', place: 'reel', type: 'reel', title: 'Reel de la tienda en el simulador', thumb: '/reel-escena.svg', url: '/simulador', sim: true, created: 0, live: false },
    { key: 'sim:post', kind: 'sim', place: 'post', type: 'post', title: 'Publicación de la tienda en el simulador', thumb: '/post-foto.svg', url: '/simulador', sim: true, created: 0, live: false },
  ];
  const accepts = (place) => scope === 'page' || (!!tgt && tgt.place === place);
  const salePlace = () => (scope === 'page' ? ['live', 'reel', 'post'][Math.floor(Math.random() * 3)] : tgt ? tgt.place : null);
  const edits = {};
  const added = [];
  let rules = { quick_hold_min: 10, threshold_type: 'pieces', threshold_value: 3, max_unpaid: 10, score_priority: 1, score_min_level: 'frecuente', pay_window_min: 120 };
  let base = [];
  const extra = {};
  const people = [];
  const waitlist = [];
  const log = [];
  const timers = [];
  let seq = 0;
  let me = null;

  const status = () => (archived ? 'none' : statusOverride || (live ? live.status : 'none'));
  const item = (code) => base.find((i) => i.code === code && !i.inactive);
  const anyItem = (code) => base.find((i) => i.code === code);
  const stockOf = (i) => i.available + (extra[i.code] || 0);
  const count = (field, code) => people.reduce((s, p) => s + (p[field][code] || 0), 0);
  const avail = (code) => {
    const it = item(code);
    return it ? Math.max(0, stockOf(it) - count('held', code) - count('sold', code)) : 0;
  };
  const linesOf = (p, field = 'held') => base.filter((i) => p[field][i.code]).map((i) => ({ code: i.code, name: i.name, price: i.price, qty: p[field][i.code] }));
  const totalOf = (p) => linesOf(p).reduce((s, l) => s + l.qty * l.price, 0);
  const piecesOf = (p) => linesOf(p).reduce((s, l) => s + l.qty, 0);
  const linesText = (ls) => ls.map((l) => `• #${l.code} ${l.name} x${l.qty} — ${money(l.qty * l.price)}`).join('\n');
  const thresholdText = () => {
    const v = rules.threshold_value;
    if (rules.threshold_type === 'amount') return `${money(v)} o más en total`;
    if (rules.threshold_type === 'items') return `${v} productos distintos o más`;
    return `${v} piezas o más`;
  };
  const metric = (p) => (rules.threshold_type === 'amount' ? totalOf(p) : rules.threshold_type === 'items' ? linesOf(p).length : piecesOf(p));
  const frequent = (p) => p.vip || (!!rules.score_priority && (rules.score_min_level === 'vip' ? p.vip : p.level !== 'nuevo'));
  const isPriority = (p) => frequent(p) || Number(rules.quick_hold_min) === 0 || metric(p) >= rules.threshold_value;
  const closeAt = () => closedAt + rules.pay_window_min * MIN;
  const deadline = (p) => {
    let d = p.tier === 'quick' ? p.quickUntil : Infinity;
    if (status() === 'closed') d = Math.min(d, closeAt());
    return d;
  };
  const ruleLine = (p) => {
    if (status() === 'closed') return `Tienes hasta las ${hour(deadline(p))} para pagar.`;
    if (p.tier === 'priority') return frequent(p) ? 'Por ser cliente frecuente, te guardamos tu pedido hasta el cierre de la venta.' : 'Te guardamos tu pedido hasta el cierre de la venta.';
    return `Apartado hasta las ${hour(p.quickUntil)}. Si llevas ${thresholdText()}, te lo guardamos hasta el cierre de la venta.`;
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
    const p = { id: ++seq, name, me: !!opts.me, level: opts.level || 'nuevo', vip: false, status: 'normal', held: {}, sold: {}, tier: 'quick', quickUntil: 0, charge: null, charges: 0, expired: 0, cancels: 0, addr: '', phone: opts.phone || '', paid: [], prior: opts.prior || 0 };
    people.push(p);
    return p;
  }

  async function refresh() {
    try {
      const r = await fetch('/api/public/live');
      const s = await r.json();
      live = s.live;
      base = (s.items || []).filter((i) => !(edits[i.code] && edits[i.code].removed)).map((i) => ({ ...i, ...(edits[i.code] || {}) })).concat(added.filter((i) => !i.removed));
      if (s.rules) rules = { ...rules, ...s.rules };
    } catch {
      /* sin conexión: se conserva lo último */
    }
    changed();
  }

  function hold(p, code, qty) {
    const it = item(code);
    const room = Math.max(0, rules.max_unpaid - piecesOf(p));
    if (!room) return { error: 'max' };
    let ask = qty;
    let capped = false;
    if (ask > room) {
      ask = room;
      capped = true;
    }
    const got = Math.min(ask, avail(code));
    const wait = ask - got;
    if (got > 0) {
      if (!piecesOf(p)) {
        p.tier = 'quick';
        p.quickUntil = Date.now() + rules.quick_hold_min * MIN;
      }
      p.held[code] = (p.held[code] || 0) + got;
      note('apartado', `${p.name} apartó #${code} ${it.name} x${got}`);
    }
    if (wait > 0) {
      waitlist.push({ pid: p.id, code, qty: wait, at: Date.now() });
      note('espera', `${p.name} quedó en espera de #${code} x${wait}`);
    }
    let upgraded = false;
    if (got > 0 && p.tier === 'quick' && isPriority(p)) {
      p.tier = 'priority';
      upgraded = true;
    }
    return { it, got, wait, capped, upgraded };
  }

  function holdReply(p, code, qty) {
    if (status() !== 'live') return { text: tx('sin_venta') };
    const it = item(code);
    if (!it) return { text: `No encontré el #${code}. En esta venta van: ${base.map((i) => '#' + i.code).join(', ') || 'ninguno todavía'}.`, buttons: [SUMMARY] };
    const r = hold(p, code, qty);
    if (r.error === 'max') return { text: `Llegaste al máximo de ${rules.max_unpaid} piezas apartadas sin pagar. Paga tu pedido para seguir apartando.`, buttons: [SUMMARY] };
    const out = [];
    if (r.got > 0) {
      out.push(`✅ Apartado: ${it.name} (#${code}) x${r.got} — ${money(r.got * it.price)}`);
      if (r.wait > 0) out.push(`Del #${code} ya no quedaban más; te anoté ${r.wait} en lista de espera.`);
    } else out.push(`😕 Se agotó el #${code} (${it.name}). Te anoté en la lista de espera; si se libera, te aviso.`);
    if (r.capped) out.push('Ajustamos la cantidad al máximo de piezas sin pagar.');
    if (r.upgraded) out.push('🎉 Con eso, te guardamos tu pedido hasta el cierre de la venta.');
    changed();
    if (r.got > 0) {
      out.push(`Llevas ${money(totalOf(p))} en este pedido.${r.upgraded ? '' : ' ' + ruleLine(p)}`);
      return { text: out.join('\n'), buttons: btns(p) };
    }
    return { text: out.join('\n'), buttons: [SUMMARY] };
  }

  function release(p, why) {
    const codes = Object.keys(p.held).map(Number);
    for (const k of codes) delete p.held[k];
    p.tier = 'quick';
    if (why === 'vencido') p.expired += 1;
    note(why === 'vencido' ? 'vencido' : 'cancelado', why === 'vencido' ? `Venció el apartado de ${p.name}` : why === 'cliente' ? `${p.name} canceló su pedido` : `La tienda canceló el pedido de ${p.name}`);
    for (const c of codes) processWaitlist(c);
    changed();
  }

  function processWaitlist(code) {
    for (const w of waitlist) {
      if (w.code !== code || w.qty <= 0) continue;
      const p = people.find((x) => x.id === w.pid);
      if (!p || p.status === 'blocked') continue;
      const n = Math.min(w.qty, avail(code));
      if (!n) break;
      if (!piecesOf(p)) {
        p.tier = 'quick';
        p.quickUntil = Date.now() + rules.quick_hold_min * MIN;
      }
      p.held[code] = (p.held[code] || 0) + n;
      w.qty -= n;
      if (p.tier === 'quick' && isPriority(p)) p.tier = 'priority';
      note('espera', `Se liberó #${code} y pasó a ${p.name} (x${n})`);
      if (p.me) bot({ text: `🎉 Se liberó el #${code} (${item(code).name}) y ya es tuyo: x${n}. ${ruleLine(p)}`, buttons: btns(p) });
    }
  }

  function summary(p) {
    if (!totalOf(p)) return { text: 'Aún no tienes piezas apartadas. ' + HELP };
    const parts = [`${linesText(linesOf(p))}\nTotal: ${money(totalOf(p))}`];
    parts.push(p.charge ? `Tienes un cobro activo hasta las ${hour(p.charge.expires)}. Revisa la app de tu banco.` : ruleLine(p));
    return { text: '🧾 Tu pedido\n' + parts.join('\n\n'), buttons: btns(p) };
  }

  let payStep = {};
  let conv = null;
  function proceedPay() {
    if (!totalOf(me)) {
      conv = null;
      return { text: 'No tienes piezas apartadas por pagar. ' + HELP };
    }
    if (!me.addr) {
      conv = 'addr';
      return { text: `${tx('pedir_direccion')}\nEscribe tu dirección en este formato, separando con comas:\n${V.FORMAT}\n\nEjemplo: ${V.SAMPLE}\n\nO escribe "recojo en tienda".\n\nEn el modo general nada de esto se guarda: puedes inventar los datos.` };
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
    me.charges += 1;
    chargesMade += 1;
    me.charge = { id: ++seq, amount: totalOf(me), expires: Date.now() + 10 * MIN };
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
      const a = V.address(text.slice(0, 300));
      if (!a.ok) return { text: a.error };
      me.addr = a.value;
      payStep.addrOk = true;
      return proceedPay();
    }
    if (conv === 'phone') {
      const ph = V.phone(text);
      if (!ph.ok) return { text: ph.error };
      me.phone = ph.value;
      payStep.phoneOk = true;
      return proceedPay();
    }
    if ((conv === 'addrConfirm' || conv === 'phoneConfirm') && /^(si|ok|va|correcto)\b/.test(norm(text))) return postbackReply(conv === 'addrConfirm' ? 'ADDR_OK' : 'PHONE_OK');
    const w = parseWant(text);
    if (w) return holdReply(me, w.code, w.qty);
    const t = norm(text);
    if (/\b(resumen|pedido|mi pedido|carrito)\b/.test(t)) return summary(me);
    if (/^cancelar( (mi )?pedido)?$/.test(t)) return askCancel();
    if (/\b(pagar|pago|cobro|cobrar)\b/.test(t)) return startPay();
    if (status() !== 'live') return { text: `${greet(me.name)} ${tx('sin_venta')}`, buttons: [SUMMARY] };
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
      return { text: `Escribe la nueva dirección con el formato:\n${V.FORMAT}\n\nO escribe "recojo en tienda".` };
    }
    if (p === 'PHONE_CHANGE') {
      conv = 'phone';
      me.phone = '';
      return { text: 'Escribe tu celular de 10 dígitos, por ejemplo 971 123 4567.' };
    }
    return null;
  }

  function settle(p, amount) {
    const ls = linesOf(p);
    for (const [k, v] of Object.entries(p.held)) p.sold[k] = (p.sold[k] || 0) + v;
    for (const k of Object.keys(p.held)) delete p.held[k];
    const t = Date.now();
    const pay = { lines: ls, amount, at: t, tracking: 'SIM' + String(t).slice(-7) };
    p.paid.unshift(pay);
    p.charge = null;
    p.charges = 0;
    p.tier = 'quick';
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
        } else if (p.me) bot({ text: `Tu cobro venció sin pago. Aún tienes tu pedido apartado ${Number.isFinite(deadline(p)) ? 'hasta las ' + hour(deadline(p)) : 'hasta el cierre de la venta'}. Toca Pagar para generar otro.`, buttons: btns(p) });
        changed();
      }
      if (!p.charge && piecesOf(p) && t > deadline(p)) {
        release(p, 'vencido');
        if (p.me) bot({ text: tx('plazo_vencido') });
      }
    }
  }

  // Otros clientes del live, para ver competencia por las piezas y el panel con movimiento.
  function crowd() {
    const mk = {};
    const fake = {
      mari: () => { const p = person('Mari', { level: 'frecuente', phone: '9510000000', prior: 4 }); p.addr = 'Recojo en tienda'; return p; },
      luis: () => { const p = person('Luis', { phone: '9710000000' }); p.addr = 'Av. Hidalgo 45, Col. Centro, C.P. 70000, Juchitán de Zaragoza, Oaxaca'; return p; },
      coco: () => { const p = person('Coco', { phone: '9580000000' }); p.addr = 'Calle 5 de Mayo 8, Col. Guichivere, C.P. 70760, Santo Domingo Tehuantepec, Oaxaca'; return p; },
    };
    const who = (k) => (mk[k] ||= fake[k]());
    const say = (p, text, act) => {
      if (status() !== 'live' || p.status === 'deleted') return;
      const place = salePlace();
      if (act && !place) return;
      onComment({ name: p.name, text, place: place || 'live' });
      if (act) act();
    };
    later(() => say(who('luis'), '¡qué bonitas!'), 1200);
    later(() => { const p = who('mari'); say(p, 'QUIERO #5', () => { hold(p, 5, 1); changed(); }); }, 7000);
    later(() => say(who('coco'), '¿hacen envíos a Tehuantepec?'), 14000);
    later(() => { const p = who('luis'); say(p, 'QUIERO 2 #4', () => { hold(p, 4, 2); changed(); }); }, 22000);
    later(() => { const p = who('coco'); say(p, 'QUIERO #6', () => { hold(p, 6, 1); changed(); }); }, 40000);
    later(() => say(who('mari'), 'me encanta el rebozo'), 52000);
    later(() => {
      const luis = who('luis');
      if (piecesOf(luis) && luis.status === 'normal') settle(luis, totalOf(luis));
    }, 60000);
    const names = ['Lupita', 'Rosa', 'Beto', 'Dani', 'Sofi', 'Toño', 'Isa', 'Paty', 'Fer', 'Male', 'Chuy', 'Nayeli'];
    const made = {};
    const bot = (n) => {
      if (made[n]) return made[n];
      const p = person(n, { phone: '97100000' + String(10 + Math.floor(Math.random() * 89)) });
      p.addr = ['Recojo en tienda', 'Calle Hidalgo 14, Col. Centro, C.P. 70110, Ixtepec, Oaxaca', 'Av. Juárez 220, Col. Cheguigo, C.P. 70000, Juchitán de Zaragoza, Oaxaca'][Math.floor(Math.random() * 3)];
      return (made[n] = p);
    };
    let last = [];
    const randomOrder = () => {
      const ready = names.filter((n) => !last.includes(n) && (!made[n] || (!piecesOf(made[n]) && !made[n].charge && made[n].status === 'normal')));
      const codes = base.map((i) => i.code).filter((c) => avail(c) >= 2);
      if (status() === 'live' && ready.length && codes.length) {
        const p = bot(ready[Math.floor(Math.random() * ready.length)]);
        const code = codes[Math.floor(Math.random() * codes.length)];
        const qty = avail(code) >= 5 && Math.random() < 0.3 ? 2 : 1;
        last = [p.name, ...last].slice(0, 4);
        say(p, qty > 1 ? `QUIERO ${qty} #${code}` : Math.random() < 0.5 ? `QUIERO #${code}` : `quiero #${code}`, () => { hold(p, code, qty); changed(); });
        if (Math.random() < 0.65) later(() => { if (piecesOf(p) && p.status === 'normal') settle(p, totalOf(p)); }, 20000 + Math.random() * 45000);
      }
      later(randomOrder, 15000 + Math.random() * 35000);
    };
    later(randomOrder, 30000 + Math.random() * 15000);
  }

  // Responde como /api/panel/* del servidor, pero con los datos de este navegador.
  const fail = (m) => { throw new Error(m); };
  const pinned = () => `🛍️ Para pedir comenta: QUIERO #código\nEjemplo: QUIERO #3, o QUIERO 2 #3 para dos piezas\nTe respondemos por Messenger con tu pedido y tu pago. Solo tomamos pedidos mientras la venta esté abierta.\n¿No te respondimos? Escríbenos a m.me/genérico con el mismo formato.\n\n${base.filter((i) => !i.inactive).map((i) => `#${i.code} ${i.name} $${i.price}`).join('\n')}`;
  const lineRows = (p, ls) => ls.map((l) => ({ ...l, id: `${p.id}-${l.code}` }));
  const csim = (p) => (p.me ? 'general' : 'bot');
  function setStock(code, stock) {
    const it = anyItem(code);
    if (!it) fail('Ese producto ya no existe.');
    const n = Math.max(0, Math.round(+stock || 0));
    if (n < count('held', code) + count('sold', code)) fail('El stock no puede ser menor a las piezas apartadas y pagadas.');
    const before = stockOf(it);
    extra[code] = n - it.available;
    if (n !== before) note('stock', `Stock de #${code}: ${n}`);
    if (n > before) processWaitlist(code);
  }
  function edit(code, patch) {
    const a = added.find((i) => i.code === code);
    if (a) Object.assign(a, patch);
    else edits[code] = { ...(edits[code] || {}), ...patch };
    const it = anyItem(code);
    if (it) Object.assign(it, patch);
  }
  function overview() {
    const l = archived || !live ? null : {
      id: 1, title: titleOver || live.title || 'Venta de demostración', status: status(), closed_at: closedAt || null, ...rules, scope, target: tgt,
      items: base.map((i) => ({ id: i.code, code: i.code, name: i.name, price: i.price, stock: stockOf(i), held: count('held', i.code), sold: count('sold', i.code), active: i.inactive ? 0 : 1, available: avail(i.code) })),
      pinned: pinned(),
    };
    return {
      live: l,
      products: base.map((i) => ({ id: i.code, name: i.name, price: i.price, stock: stockOf(i) })),
      settings: { charges_enabled: !paused, cancel_limit: cancelLimit },
      botTexts: FIELDS.map((f) => ({ ...f, value: tx(f.key) })),
      mode: { mock: true, messenger: false, maxAmount: 0, demo: true, local: true },
      counters: { chargesToday: chargesMade, dailyCap: 0 },
      warnings: [],
      role: 'local',
    };
  }
  function orders() {
    const pending = people.filter((p) => piecesOf(p)).map((p) => ({
      id: p.id, client_id: p.id, cname: p.name, csim: csim(p), cstatus: p.status === 'deleted' ? 'normal' : p.status, tier: p.tier,
      deadline: Number.isFinite(deadline(p)) ? deadline(p) : 0, charge: p.charge ? { expires_at: p.charge.expires } : null, cancel_pending: 0,
      lines: lineRows(p, linesOf(p)), total: totalOf(p), charges_count: p.charges,
    }));
    const paid = [];
    for (const p of people) p.paid.forEach((x, k) => paid.push({
      id: `${p.id}-${k}`, client_id: p.id, cname: p.name, cphone: p.phone ? maskPhone(p.phone) : '', csim: csim(p), address: p.addr, paid_at: x.at, flagged: 0,
      lines: lineRows(p, x.lines), total: x.amount, charge: { amount: x.amount, tracking_key: x.tracking, simulated: 1 },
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
  function setScope(sc, key) {
    if (!['page', 'post', 'next_live'].includes(sc)) fail('Opción no válida');
    const t = sc === 'post' ? SIMS.find((x) => x.key === key) : null;
    if (sc === 'post' && !t) fail('Elige una publicación de la lista.');
    scope = sc;
    tgt = t;
    note('venta', sc === 'page' ? 'La venta aplica en toda la página' : sc === 'next_live' ? 'La venta aplica en el próximo live' : `La venta aplica solo en: ${t.title}`);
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
        if (body.charges_enabled !== undefined && body.charges_enabled === paused) api.togglePause();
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
        archived = false;
        statusOverride = 'draft';
        closedAt = 0;
        titleOver = String(body.title || 'Venta de hoy').slice(0, 80);
        api.setRules(body);
        setScope(body.scope || 'page', body.key);
        note('live', `Venta creada: ${titleOver}`);
        return { ok: true };
      }
      if (seg[0] === 'lives') {
        if (seg[2] === 'scope') { setScope(body.scope, body.key); return { ok: true }; }
        if (seg[2] === 'start') { statusOverride = 'live'; closedAt = 0; note('live', 'Venta abierta'); return { ok: true }; }
        if (seg[2] === 'close') { api.closeLive(); return { ok: true }; }
        if (seg[2] === 'archive') { archived = true; note('live', 'Venta archivada'); return { ok: true }; }
        if (seg[2] === 'items') { const code = +body.productId; edit(code, { inactive: false }); if (body.stock !== '' && body.stock != null) setStock(code, body.stock); return { ok: true }; }
        if (method === 'PATCH') { if (body.title) titleOver = String(body.title).slice(0, 80); api.setRules(body); return { ok: true }; }
      }
      if (seg[0] === 'items' && method === 'PATCH') {
        const code = +seg[1];
        setStock(code, body.stock);
        edit(code, { inactive: !body.active });
        return { ok: true };
      }
      if (seg[0] === 'products') {
        if (method === 'POST') {
          const price = Math.round(+body.price * 100) / 100;
          if (!String(body.name || '').trim() || !(price > 0)) fail('Nombre y precio son obligatorios.');
          const code = Math.max(0, ...base.map((i) => i.code), ...added.map((i) => i.code)) + 1;
          added.push({ code, name: String(body.name).trim().slice(0, 80), price, available: Math.max(0, Math.round(+body.stock || 0)) });
          base.push(added[added.length - 1]);
          note('catalogo', `Producto agregado: #${code}`);
          return { ok: true };
        }
        const code = +seg[1];
        if (method === 'DELETE') {
          if (count('held', code)) fail('Ese producto tiene piezas apartadas.');
          edit(code, { removed: true });
          base = base.filter((i) => i.code !== code);
          note('catalogo', `Producto quitado: #${code}`);
          return { ok: true };
        }
        if (method === 'PATCH') {
          const price = Math.round(+body.price * 100) / 100;
          edit(code, { name: String(body.name || '').trim().slice(0, 80) || anyItem(code).name, price: price > 0 ? price : anyItem(code).price });
          setStock(code, body.stock);
          return { ok: true };
        }
      }
      if (seg[0] === 'orders' && seg[2] === 'cancel') { const m = api.cancel(+seg[1]); if (m) fail(m); return { ok: true }; }
      if (seg[0] === 'order-items' && seg[2] === 'cancel') {
        const [pid, code] = seg[1].split('-').map(Number);
        const p = who(pid);
        if (p.charge) fail('Este cliente está pagando en este momento.');
        delete p.held[code];
        note('cancelado', `Se quitó #${code} del pedido de ${p.name}`);
        processWaitlist(code);
        return { ok: true };
      }
      if (seg[0] === 'clients') {
        const p = who(seg[1]);
        if (method === 'DELETE') { const m = api.forget(p.id); if (m) fail(m); return { ok: true }; }
        const a = seg[2];
        if ((a === 'block' && p.status !== 'blocked') || (a === 'unblock' && p.status === 'blocked')) api.toggleBlock(p.id);
        else if ((a === 'vip' && !p.vip) || (a === 'unvip' && p.vip)) api.toggleVip(p.id);
        else if (a === 'unsuspect') api.restore(p.id);
        return { ok: true };
      }
      fail('Acción no disponible en el modo general.');
    })();
    if (method !== 'GET') changed();
    return JSON.parse(JSON.stringify(r));
  }

  const api = {
    async join(name, persona) {
      me = person(name || 'Cliente', { me: true, level: persona === 'frecuente' ? 'frecuente' : 'nuevo', prior: persona === 'frecuente' ? 3 : 0 });
      FIELDS = await fetch('/api/bot-texts').then((r) => (r.ok ? r.json() : [])).catch(() => []);
      TX = Object.fromEntries(FIELDS.map((f) => [f.key, f.value]));
      await refresh();
      note('live', 'Venta de demostración abierta');
      timers.push(setInterval(refresh, 15000));
      timers.push(setInterval(sweep, 4000));
      crowd();
      bot({ text: `${greet(me.name)} ${HELP}` });
    },
    state() {
      return {
        live: live ? { ...live, status: status(), closedAt: closedAt ? hour(closedAt) : live.closedAt, scope, target: tgt } : null,
        items: base.map((i) => ({ ...i, available: avail(i.code), mine: me ? me.held[i.code] || 0 : 0, waiting: me ? waitlist.filter((w) => w.pid === me.id && w.code === i.code).reduce((s, w) => s + w.qty, 0) : 0 })),
        me: { name: me ? me.name : '', level: me ? (me.vip ? 'vip' : me.level) : 'nuevo', status: me ? me.status : 'normal', mode: 'general' },
        mock: true,
      };
    },
    comment(text, place = 'live') {
      onComment({ name: me.name, text, place });
      if (me.status === 'blocked') return;
      if (scope === 'next_live' && !tgt && place === 'live' && status() === 'live') {
        tgt = SIMS[0];
        note('venta', 'La venta se ligó al live del simulador');
        changed();
      }
      if (status() === 'live' && !accepts(place)) return;
      const w = parseWant(text);
      if (!w) return;
      const reply = holdReply(me, w.code, w.qty);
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
      const amount = me.charge.amount;
      const pay = settle(me, amount);
      const ev = [`Monto: ${money(amount)}`, `Fecha: ${dateTime(pay.at)}`, `Clave de rastreo: ${pay.tracking}`, `Operación: simulada-${id}`];
      later(() => bot({ paid: true, text: `${tx('pago_confirmado')}\n\n${linesText(pay.lines)}\n\nEvidencia del pago (simulada):\n${ev.join('\n')}\n\nEn el modo general este pago es simulado: no se movió dinero ni se guardó ningún dato.`, buttons: [SUMMARY] }), 500);
    },

    panelApi,
    closeLive() {
      if (status() !== 'live') return;
      statusOverride = 'closed';
      closedAt = Date.now();
      note('live', `Venta cerrada; plazo de pago hasta las ${hour(closeAt())}`);
      if (piecesOf(me)) {
        const s = summary(me);
        bot({ ...s, text: '📺 Terminó la venta. ' + s.text + '\n\nYa no tomo pedidos nuevos: solo te ayudo a pagar lo que apartaste. Para otros pedidos, escríbele directamente a la tienda.' });
      }
      changed();
    },
    reopenLive() {
      statusOverride = 'live';
      closedAt = 0;
      note('live', 'Venta reabierta (demo)');
      changed();
    },
    cancel(id) {
      const p = people.find((x) => x.id === id);
      if (!p || !piecesOf(p)) return 'Ese pedido ya no tiene piezas apartadas.';
      if (p.charge) return 'Este cliente está pagando en este momento. Se puede cancelar cuando venza su cobro.';
      release(p, 'cancelado');
      if (p.me) bot({ text: tx('cancelado') });
      return '';
    },
    toggleBlock(id) {
      const p = people.find((x) => x.id === id);
      if (!p) return;
      p.status = p.status === 'blocked' ? 'normal' : 'blocked';
      note(p.status === 'blocked' ? 'bloqueado' : 'desbloqueado', `${p.name} ${p.status === 'blocked' ? 'fue bloqueado' : 'fue desbloqueado'}`);
      if (p.status === 'blocked' && piecesOf(p) && !p.charge) release(p, 'cancelado');
      changed();
    },
    forget(id) {
      const p = people.find((x) => x.id === id);
      if (!p || p.status === 'deleted') return '';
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
      changed();
      return '';
    },
    toggleVip(id) {
      const p = people.find((x) => x.id === id);
      if (!p) return;
      p.vip = !p.vip;
      if (p.vip && piecesOf(p)) p.tier = 'priority';
      note('vip', `${p.name} ${p.vip ? 'ahora es VIP' : 'ya no es VIP'}`);
      changed();
    },
    restore(id) {
      const p = people.find((x) => x.id === id);
      if (!p) return;
      p.status = 'normal';
      p.charges = 0;
      note('desbloqueado', `${p.name} volvió a estado normal`);
      changed();
    },
    addStock(code, delta) {
      const it = item(code);
      if (!it) return;
      const next = (extra[code] || 0) + delta;
      if (it.available + next < count('held', code) + count('sold', code)) return;
      extra[code] = next;
      note('stock', `Stock de #${code} ${delta > 0 ? '+' : ''}${delta}`);
      if (delta > 0) processWaitlist(code);
      changed();
    },
    togglePause() {
      paused = !paused;
      note('cobros', paused ? 'Cobros pausados (interruptor de emergencia)' : 'Cobros reactivados');
      changed();
    },
    setRules(r) {
      rules = { ...rules, ...r };
      for (const p of people) if (piecesOf(p) && p.tier === 'quick' && isPriority(p)) p.tier = 'priority';
      note('reglas', 'Reglas del apartado actualizadas');
      changed();
    },
  };
  return api;
};
