// Modo general del simulador: todo ocurre en este navegador. No se envía ni se guarda nada en el servidor.
window.YQLocal = function YQLocal({ onMsg, onLive, onComment }) {
  const PAY = { title: 'Pagar', payload: 'PAGAR' };
  const SUMMARY = { title: 'Mi pedido', payload: 'RESUMEN' };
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
  const HELP = 'Para pedir, comenta en el live: QUIERO #código, o QUIERO 2 #código para dos piezas.';
  const OFF = 'Solo tomo pedidos durante el live. Fuera del live no estoy en servicio para pedidos nuevos; si necesitas algo, escríbele directamente a la tienda.';

  let live = null;
  let rules = { quick_hold_min: 10, threshold_type: 'pieces', threshold_value: 3, max_unpaid: 10, score_priority: 1, score_min_level: 'frecuente' };
  let base = [];
  let me = { name: 'Cliente', persona: 'nuevo' };
  const held = {};
  const sold = {};
  const waiting = {};
  let tier = 'quick';
  let quickUntil = 0;
  let addr = '';
  let phone = '';
  let conv = null;
  let charge = null;
  let seq = 0;

  const item = (code) => base.find((i) => i.code === code);
  const lines = () => base.filter((i) => held[i.code]).map((i) => ({ code: i.code, name: i.name, price: i.price, qty: held[i.code] }));
  const total = () => lines().reduce((s, l) => s + l.qty * l.price, 0);
  const pieces = () => lines().reduce((s, l) => s + l.qty, 0);
  const linesText = (ls) => ls.map((l) => `• #${l.code} ${l.name} x${l.qty} — ${money(l.qty * l.price)}`).join('\n');
  const frequent = () => me.persona === 'frecuente' && rules.score_priority && rules.score_min_level !== 'vip';
  const thresholdText = () => {
    const v = rules.threshold_value;
    if (rules.threshold_type === 'amount') return `${money(v)} o más en total`;
    if (rules.threshold_type === 'items') return `${v} productos distintos o más`;
    return `${v} piezas o más`;
  };
  const metric = () => (rules.threshold_type === 'amount' ? total() : rules.threshold_type === 'items' ? lines().length : pieces());
  const isPriority = () => frequent() || Number(rules.quick_hold_min) === 0 || metric() >= rules.threshold_value;
  const ruleLine = () => {
    if (live && live.status === 'closed') return 'Tienes hasta el cierre del plazo de pago para pagar.';
    if (tier === 'priority') return frequent() ? 'Por ser cliente frecuente, te guardamos tu pedido hasta el final del live.' : 'Te guardamos tu pedido hasta el final del live.';
    return `Apartado hasta las ${hour(quickUntil)}. Si llevas ${thresholdText()}, te lo guardamos hasta el final del live.`;
  };
  const canPay = () => !charge && total() > 0;
  const btns = () => (canPay() ? [PAY, SUMMARY] : [SUMMARY]);
  const bot = (m) => onMsg({ dir: 'bot', ...m });
  const user = (text) => onMsg({ dir: 'user', text });

  async function refresh() {
    try {
      const r = await fetch('/api/public/live');
      const s = await r.json();
      live = s.live;
      base = s.items || [];
      if (s.rules) rules = s.rules;
    } catch {
      /* sin conexión: se conserva lo último */
    }
    onLive();
  }

  function summary() {
    if (!total()) return { text: 'Aún no tienes piezas apartadas. ' + HELP };
    const parts = [`${linesText(lines())}\nTotal: ${money(total())}`];
    parts.push(charge ? `Tienes un cobro activo hasta las ${hour(charge.expires)}. Revisa la app de tu banco.` : ruleLine());
    return { text: '🧾 Tu pedido\n' + parts.join('\n\n'), buttons: btns() };
  }

  function want(qty, code) {
    if (!live || live.status !== 'live') return { text: 'Ahorita no hay un live activo. ' + OFF };
    const it = item(code);
    if (!it) return { text: `No encontré el #${code}. En este live van: ${base.map((i) => '#' + i.code).join(', ') || 'ninguno todavía'}.`, buttons: [SUMMARY] };
    const out = [];
    let mine = held[code] || 0;
    let ask = qty;
    const room = Math.max(0, rules.max_unpaid - pieces());
    if (!room) return { text: `Llegaste al máximo de ${rules.max_unpaid} piezas apartadas sin pagar. Paga tu pedido para seguir apartando.`, buttons: [SUMMARY] };
    let capped = false;
    if (ask > room) {
      ask = room;
      capped = true;
    }
    const avail = Math.max(0, it.available - mine - (sold[code] || 0));
    const got = Math.min(ask, avail);
    const wait = ask - got;
    if (got > 0) {
      if (!pieces()) {
        tier = 'quick';
        quickUntil = Date.now() + rules.quick_hold_min * MIN;
      }
      held[code] = mine + got;
      out.push(`✅ Apartado: ${it.name} (#${code}) x${got} — ${money(got * it.price)}`);
      if (wait > 0) out.push(`Del #${code} ya no quedaban más; te anoté ${wait} en lista de espera.`);
    } else {
      out.push(`😕 Se agotó el #${code} (${it.name}). Te anoté en la lista de espera; si se libera, te aviso.`);
    }
    if (wait > 0) waiting[code] = (waiting[code] || 0) + wait;
    if (capped) out.push('Ajustamos la cantidad al máximo de piezas sin pagar.');
    let upgraded = false;
    if (got > 0 && tier === 'quick' && isPriority()) {
      tier = 'priority';
      upgraded = true;
      out.push('🎉 Con eso, te guardamos tu pedido hasta el final del live.');
    }
    onLive();
    if (got > 0) {
      out.push(`Llevas ${money(total())} en este pedido.${upgraded ? '' : ' ' + ruleLine()}`);
      return { text: out.join('\n'), buttons: btns() };
    }
    return { text: out.join('\n'), buttons: [SUMMARY] };
  }

  function parseWant(text) {
    const m = norm(text).match(/^quiero\s+(?:(\d{1,3})\s+)?#(\d{1,4})$/);
    if (!m) return null;
    return { qty: +(m[1] || 1), code: +m[2] };
  }

  function proceedPay(step = {}) {
    if (!total()) {
      conv = null;
      return { text: 'No tienes piezas apartadas por pagar. ' + HELP };
    }
    if (!addr) {
      conv = 'addr';
      return { text: '📦 ¿A dónde te enviamos tu pedido? Escribe tu dirección, o "recojo en tienda".\n\nEn el modo general nada de esto se guarda: puedes inventar los datos.' };
    }
    if (!step.addrOk) {
      conv = 'addrConfirm';
      return { text: `¿Te lo enviamos a: ${addr}?`, quick: [{ title: 'Sí', payload: 'ADDR_OK' }, { title: 'Cambiar', payload: 'ADDR_CHANGE' }] };
    }
    if (!phone) {
      conv = 'phone';
      return { text: '📱 Escribe tu celular de 10 dígitos. Ahí te llega el cobro CoDi, en la app de tu banco.' };
    }
    if (!step.phoneOk) {
      conv = 'phoneConfirm';
      return { text: `¿Te enviamos el cobro al celular ${maskPhone(phone)}?`, quick: [{ title: 'Sí', payload: 'PHONE_OK' }, { title: 'Cambiar', payload: 'PHONE_CHANGE' }] };
    }
    conv = null;
    charge = { id: ++seq, amount: total(), expires: Date.now() + 10 * MIN };
    return {
      text: `📲 Modo general de la demo: simulamos un cobro CoDi por ${money(charge.amount)} (celular ${maskPhone(phone)}). Acéptalo en la tarjeta de banco simulado antes de las ${hour(charge.expires)}.\nEn cuanto se confirme, te aviso aquí con la evidencia del pago.`,
      bankAccept: charge.id,
    };
  }
  let payStep = {};

  function startPay() {
    if (charge) return { text: `Ya tienes un cobro activo hasta las ${hour(charge.expires)}. Revisa la app de tu banco y acéptalo ahí.` };
    payStep = {};
    return proceedPay(payStep);
  }

  function handleText(text) {
    if (conv === 'addr') {
      const a = text.trim().slice(0, 300);
      if (a.length < 4) return { text: 'Escribe una dirección un poco más completa, o "recojo en tienda".' };
      addr = a;
      payStep.addrOk = true;
      return proceedPay(payStep);
    }
    if (conv === 'phone') {
      const d = text.replace(/\D/g, '').replace(/^52(?=\d{10}$)/, '');
      if (!/^\d{10}$/.test(d)) return { text: 'El celular debe tener 10 dígitos, sin lada internacional. Intenta de nuevo.' };
      phone = d;
      payStep.phoneOk = true;
      return proceedPay(payStep);
    }
    if ((conv === 'addrConfirm' || conv === 'phoneConfirm') && /^(si|ok|va|correcto)\b/.test(norm(text))) return postbackReply(conv === 'addrConfirm' ? 'ADDR_OK' : 'PHONE_OK');
    const w = parseWant(text);
    if (w) return want(w.qty, w.code);
    const t = norm(text);
    if (/\b(resumen|pedido|mi pedido|carrito)\b/.test(t)) return summary();
    if (/\b(pagar|pago|cobro|cobrar)\b/.test(t)) return startPay();
    const hi = `¡Hola ${me.name.split(' ')[0]}!`;
    if (!live || live.status !== 'live') return { text: `${hi} Ahorita no hay un live activo. ${OFF}`, buttons: [SUMMARY] };
    return { text: `${hi} ${HELP}`, buttons: [SUMMARY] };
  }

  function postbackReply(p) {
    if (p === 'PAGAR') return startPay();
    if (p === 'RESUMEN') return summary();
    if (p === 'ADDR_OK') {
      payStep.addrOk = true;
      return proceedPay(payStep);
    }
    if (p === 'PHONE_OK') {
      payStep.phoneOk = true;
      return proceedPay(payStep);
    }
    if (p === 'ADDR_CHANGE') {
      conv = 'addr';
      addr = '';
      return { text: 'Escribe la nueva dirección, o "recojo en tienda".' };
    }
    if (p === 'PHONE_CHANGE') {
      conv = 'phone';
      phone = '';
      return { text: 'Escribe tu celular de 10 dígitos.' };
    }
    return null;
  }

  function sweep() {
    const t = Date.now();
    if (charge && t > charge.expires + MIN) {
      charge = null;
      bot({ text: 'Tu cobro venció sin pago. Si aún quieres tus piezas, toca Pagar para generar otro.', buttons: btns() });
    }
    if (!charge && tier === 'quick' && pieces() && t > quickUntil) {
      for (const k of Object.keys(held)) delete held[k];
      bot({ text: '⌛ Se venció tu plazo de pago y tus piezas se liberaron. Si aún las quieres, vuelve a pedirlas en el live.' });
      onLive();
    }
  }

  const VIEWERS = [['Luis', '¡qué bonitas!'], ['Mari', '¿de qué tela es el rebozo?'], ['Coco', '¿hacen envíos a Juchitán?'], ['Pau', 'me encantan los aretes']];
  let vi = 0;
  function viewer() {
    if (!live || live.status !== 'live') return;
    const [n, t] = VIEWERS[vi++ % VIEWERS.length];
    onComment({ name: n, text: t });
  }

  return {
    async join(name, persona) {
      me = { name: name || 'Cliente', persona: persona === 'frecuente' ? 'frecuente' : 'nuevo' };
      await refresh();
      setInterval(refresh, 15000);
      setInterval(sweep, 5000);
      setTimeout(viewer, 1500);
      setInterval(viewer, 25000);
      bot({ text: `¡Hola ${me.name.split(' ')[0]}! Soy el asistente de la tienda. ${HELP}` });
    },
    state() {
      return {
        live,
        items: base.map((i) => ({ ...i, available: Math.max(0, i.available - (held[i.code] || 0) - (sold[i.code] || 0)), mine: held[i.code] || 0, waiting: waiting[i.code] || 0 })),
        me: { name: me.name, level: me.persona === 'frecuente' ? 'frecuente' : 'nuevo', status: 'normal', mode: 'general' },
        mock: true,
      };
    },
    comment(text) {
      onComment({ name: me.name, text });
      const w = parseWant(text);
      if (!w) return;
      const reply = want(w.qty, w.code);
      setTimeout(() => bot({ ...reply, fromComment: text }), 350);
    },
    message(text) {
      user(text);
      const reply = handleText(text);
      if (reply) setTimeout(() => bot(reply), 300);
    },
    postback(payload, title) {
      user(title || payload);
      const reply = postbackReply(payload);
      if (reply) setTimeout(() => bot(reply), 300);
    },
    bankAccept(id) {
      if (!charge || charge.id !== id) throw new Error('El cobro ya no está vigente');
      const ls = lines();
      const amount = charge.amount;
      charge = null;
      for (const k of Object.keys(held)) {
        sold[k] = (sold[k] || 0) + held[k];
        delete held[k];
      }
      tier = 'quick';
      onLive();
      const t = Date.now();
      const ev = [`Monto: ${money(amount)}`, `Fecha: ${dateTime(t)}`, `Clave de rastreo: SIM${String(t).slice(-7)}`, `Operación: simulada-${id}`];
      setTimeout(() => bot({ text: `✅ ¡Ya quedó! Tu pago se confirmó.\n\n${linesText(ls)}\n\nEvidencia del pago (simulada):\n${ev.join('\n')}\n\nEn el modo general este pago es simulado: no se movió dinero ni se guardó ningún dato.`, buttons: [SUMMARY] }), 500);
    },
  };
};
