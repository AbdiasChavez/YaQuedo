const { now, setting } = require('./db');
const { money, hour } = require('./format');
const lives = require('./lives');
const clients = require('./clients');
const orders = require('./orders');
const charges = require('./charges');
const notify = require('./notify');
const T = require('./texts');
const cfg = require('./config');
const V = require('../public/validate');

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function parseWant(text) {
  const m = norm(text).match(/^quiero\s+(?:(\d{1,3})\s+)?#(\d{1,4})$/);
  if (!m) return null;
  const qty = +(m[1] || 1);
  return qty >= 1 ? [{ code: +m[2], qty }] : [];
}

const parsePrice = (text) => {
  const t = norm(text);
  const m = t.match(/\b(precio|cuanto|info|informes)\b.*?#\s*(\d+)/);
  if (m) return { code: +m[2] };
  if (/^(info|informes|precio|precios|precios\?|info\?)$/.test(t)) return { all: true };
  return null;
};

const HELP = 'Para pedir, comenta en la publicación o el live, o escríbeme aquí: QUIERO #código y, si quieres varias, la cantidad (por ejemplo, QUIERO #3 o QUIERO 2 #3).';

function wantMessage(client, wants, live) {
  if (!live) return { text: T.t('sin_venta') };
  if (!wants.length) return { text: 'Dime el código del producto. ' + HELP, buttons: [notify.SUMMARY] };
  const results = wants.slice(0, 5).map((w) => ({ code: w.code, ...orders.hold(client.id, live.id, w.code, w.qty) }));
  require('./lives').emit();
  require('./bus').bus.emit('panel', { type: 'orders' });
  return notify.holdMessage(results, clients.get(client.id));
}

function priceMessage(q, live) {
  if (!live) return { text: T.t('sin_venta') };
  const items = lives.items(live.id).filter((i) => i.active);
  if (q.all) return { text: 'Productos de esta venta:\n' + items.map((i) => `#${i.code} ${i.name} — ${money(i.price)}${i.available > 0 ? '' : ' (agotado)'}`).join('\n') + '\n\n' + HELP };
  const it = items.find((i) => i.code === q.code);
  if (!it) return { text: `No encontré el #${q.code} en esta venta.` };
  return { text: `#${it.code} ${it.name}: ${money(it.price)}. ${it.available > 0 ? `Quedan ${it.available}.` : 'Agotado, pero puedo anotarte en lista de espera.'}\nPara apartarlo escribe QUIERO #${it.code} (o QUIERO 2 #${it.code} para dos).` };
}

async function handleComment(client, text, src = {}) {
  if (client.status === 'blocked') return null;
  const live = require('./places').route(src);
  if (!live && lives.openAll().length) return null;
  const wants = parseWant(text);
  if (wants) return wantMessage(client, wants, live);
  const q = parsePrice(text);
  if (q) return priceMessage(q, live);
  return null;
}

const payErrors = {
  suspect: 'No pudimos generar más cobros para este pedido; contacta a la tienda.',
  limit: 'No pudimos generar más cobros para este pedido; contacta a la tienda.',
  none: 'No tienes piezas apartadas por pagar. ' + HELP,
  expired: 'Tu plazo de pago ya venció y las piezas se liberaron.',
  disabled: 'Los cobros están pausados por la tienda en este momento. Tu apartado sigue vigente.',
  cap: 'La tienda alcanzó su límite de cobros de hoy. Intenta mañana.',
  phone_limit: 'Ese número alcanzó el límite de cobros de hoy.',
  pey: 'No pudimos generar el cobro. Intenta de nuevo en un momento.',
  busy: 'Hay muchos cobros en proceso. Intenta de nuevo en un minuto.',
  client_limit: 'Alcanzaste el límite de cobros de hoy.',
  estado: 'Tu pedido cambió. Revisa tu resumen.',
  empty: 'Tu pedido está vacío.',
};

function payError(r) {
  if (r.error === 'blocked') return null;
  if (r.error === 'active') return { text: `Ya tienes un cobro activo hasta las ${hour(r.charge.expires_at)}. Revisa la app de tu banco y acéptalo ahí.` };
  return { text: payErrors[r.error] || 'No pudimos continuar con el pago.', buttons: [notify.SUMMARY] };
}

const maskPhone = (p) => '••• ••• ' + String(p).slice(-4);

async function proceedPay(client, data) {
  const o = orders.get(data.orderId);
  if (!o || o.status !== 'open') {
    clients.setConv(client.id, null);
    return notify.summaryMessage(client.id);
  }
  if (!client.address) {
    clients.setConv(client.id, 'pay_address', data);
    return { text: `${T.t('pedir_direccion')}\nEscribe tu dirección en este formato, separando con comas:\n${V.FORMAT}\n\nEjemplo: ${V.SAMPLE}\n\nO escribe "recojo en tienda".\n\nTus datos se usan solo para tu pedido y tu pago. Al continuar aceptas el aviso de privacidad: ${cfg.publicUrl}/privacidad` };
  }
  if (!data.addrOk) {
    clients.setConv(client.id, 'pay_address_confirm', data);
    return { text: `¿Te lo enviamos a: ${client.address}?`, quick: [{ title: 'Sí', payload: 'ADDR_OK' }, { title: 'Cambiar', payload: 'ADDR_CHANGE' }] };
  }
  if (!client.phone) {
    clients.setConv(client.id, 'pay_phone', data);
    return { text: T.t('pedir_celular') };
  }
  if (!data.phoneOk) {
    clients.setConv(client.id, 'pay_phone_confirm', data);
    return { text: `¿Te enviamos el cobro al celular ${maskPhone(client.phone)}?`, quick: [{ title: 'Sí', payload: 'PHONE_OK' }, { title: 'Cambiar', payload: 'PHONE_CHANGE' }] };
  }
  clients.setConv(client.id, null);
  const r = await charges.create(o.id, client.phone, client.address);
  if (!r.ok) return payError(r);
  const ch = r.charge;
  const lines = [];
  if (r.grace) lines.push(`⏱️ Extendimos tu tiempo: tienes ${Math.round(cfg.charge.ttlSec / 60)} minutos para aceptar el cobro en tu banco.`);
  if (r.uncertain) lines.push('Estamos confirmando tu cobro con el banco. Si te llega la notificación, acéptala; no hace falta generar otro.');
  else if (r.simulated) lines.push(`📲 Modo general de la demo: simulamos un cobro CoDi por ${money(ch.amount)} (celular ${maskPhone(ch.phone)}). Acéptalo en la tarjeta de banco simulado antes de las ${hour(ch.expires_at)}.`);
  else lines.push(`📲 Te enviamos un cobro CoDi por ${money(ch.amount)} a la app de tu banco (celular ${maskPhone(ch.phone)}). Acéptalo antes de las ${hour(ch.expires_at)}.`);
  if (ch.amount < r.total && client.channel !== 'messenger') lines.push(`(Demo: se cobra ${money(ch.amount)} en lugar de ${money(r.total)}.)`);
  lines.push(T.t('cobro_enviado'));
  const msg = { text: lines.join('\n') };
  if (r.simulated && client.channel === 'sim') msg.bankAccept = ch.id;
  return msg;
}

async function startPay(client) {
  const r = charges.startPay(client.id);
  if (!r.ok) return payError(r);
  return proceedPay(clients.get(client.id), { orderId: r.order.id });
}

const openOf = (clientId) => require('./db').db.prepare("SELECT * FROM orders WHERE client_id=? AND status='open'").all(clientId);
const cancellable = (clientId) => openOf(clientId).filter((o) => !orders.activeCharge(o.id) && !o.cancel_pending);

function askCancel(client) {
  const open = cancellable(client.id);
  if (!open.length) {
    if (openOf(client.id).length) return { text: 'Tienes un cobro en curso. Si no lo pagas, tu pedido se libera solo cuando venza.', buttons: [notify.SUMMARY] };
    return { text: 'No tienes un pedido abierto para cancelar.', buttons: [notify.SUMMARY] };
  }
  const pieces = open.reduce((n, o) => n + orders.lines(o.id).reduce((m, l) => m + l.qty, 0), 0);
  clients.setConv(client.id, 'cancel_confirm', {});
  return { text: `¿Seguro que quieres cancelar tu pedido? ${pieces === 1 ? 'Se libera 1 pieza' : `Se liberan ${pieces} piezas`} para alguien más.`, quick: [{ title: 'Sí, cancelar', payload: 'CANCEL_YES' }, { title: 'No, lo conservo', payload: 'CANCEL_NO' }] };
}

function doCancel(client) {
  const open = cancellable(client.id);
  for (const o of open) orders.cancel(o.id, { notifyClient: false, by: 'cliente' });
  const limit = setting('cancel_limit', 10);
  if (clients.stats(client.id).byClient >= limit) clients.markSuspect(client.id, `Pasó a sospechoso: canceló ${limit} o más pedidos`);
  return { text: open.length ? 'Listo, cancelé tu pedido y liberé las piezas.' : 'No tienes un pedido abierto para cancelar.' };
}

async function handleConv(client, text, payload) {
  const data = client.conv_data ? JSON.parse(client.conv_data) : {};
  const st = client.conv_state;
  if (st === 'cancel_confirm') {
    clients.setConv(client.id, null, null);
    if (payload === 'CANCEL_YES' || /^(si|sí)\b/.test(norm(text))) return doCancel(client);
    if (payload === 'CANCEL_NO' || /^no\b/.test(norm(text))) return { text: 'Perfecto, tu pedido sigue apartado.', buttons: notify.btns(client.id) };
  }
  if (st === 'pay_address' && text) {
    const a = V.address(text.slice(0, 300));
    if (!a.ok) return { text: a.error };
    require('./db').db.prepare('UPDATE clients SET address=? WHERE id=?').run(a.value, client.id);
    return proceedPay(clients.get(client.id), { ...data, addrOk: true });
  }
  if (st === 'pay_address_confirm') {
    if (payload === 'ADDR_OK' || /^(si|sí|ok|va|correcto)\b/i.test(norm(text))) return proceedPay(client, { ...data, addrOk: true });
    if (payload === 'ADDR_CHANGE' || /cambiar/.test(norm(text))) {
      clients.setConv(client.id, 'pay_address', data);
      return { text: `Escribe la nueva dirección con el formato:\n${V.FORMAT}\n\nO escribe "recojo en tienda".` };
    }
  }
  if (st === 'pay_phone' && text) {
    const ph = V.phone(text);
    if (!ph.ok) return { text: ph.error };
    const digits = ph.value;
    const other = !clients.simulated(client) && require('./db').db.prepare("SELECT id FROM clients WHERE phone=? AND id!=? AND (channel!='sim' OR sim_mode='jurado')").get(digits, client.id);
    if (other) return { text: 'Ese número ya está registrado en otra cuenta. Usa tu propio celular.' };
    require('./db').db.prepare('UPDATE clients SET phone=? WHERE id=?').run(digits, client.id);
    return proceedPay(clients.get(client.id), { ...data, phoneOk: true });
  }
  if (st === 'pay_phone_confirm') {
    if (payload === 'PHONE_OK' || /^(si|sí|ok|va|correcto)\b/i.test(norm(text))) return proceedPay(client, { ...data, phoneOk: true });
    if (payload === 'PHONE_CHANGE' || /cambiar/.test(norm(text))) {
      clients.setConv(client.id, 'pay_phone', data);
      return { text: 'Escribe tu celular de 10 dígitos, por ejemplo 971 123 4567.' };
    }
  }
  return undefined;
}

async function handleMessage(client, text) {
  if (client.status === 'blocked') return null;
  if (client.bot_paused_until > now()) return null;
  if (client.conv_state) {
    const r = await handleConv(client, text, null);
    if (r !== undefined) return r;
  }
  const live = require('./places').direct();
  const wants = parseWant(text);
  if (wants && !live && lives.openAll().length) return { text: 'Para pedir, comenta QUIERO #código en la publicación de la venta y te respondo aquí.', buttons: [notify.SUMMARY] };
  if (wants) return wantMessage(client, wants, live);
  const q = parsePrice(text);
  if (q) return priceMessage(q, live);
  const t = norm(text);
  if (/\b(resumen|pedido|mi pedido|carrito)\b/.test(t)) return notify.summaryMessage(client.id);
  if (/^(quiero )?pagar$/.test(t)) return startPay(client);
  if (/^cancelar( (mi )?pedido)?$/.test(t)) return askCancel(client);
  if (/\b(pagar|pago|cobro|cobrar)\b/.test(t)) return notify.summaryMessage(client.id);
  if (!live && !lives.openAll().length) return { text: `${T.greet(client.name)} ${T.t('sin_venta')}`, buttons: [notify.SUMMARY] };
  return { text: `${T.greet(client.name)} ${HELP}`, buttons: [notify.SUMMARY] };
}

async function handlePostback(client, payload) {
  if (client.status === 'blocked') return null;
  if (client.conv_state) {
    const r = await handleConv(client, '', payload);
    if (r !== undefined) return r;
  }
  if (payload === 'CANCELAR') return askCancel(client);
  if (payload === 'PAGAR') return startPay(client);
  if (payload === 'RESUMEN') return notify.summaryMessage(client.id);
  if (payload === 'START') return { text: `${T.greet(client.name)} ${HELP}`, buttons: [notify.SUMMARY] };
  if (['ADDR_OK', 'ADDR_CHANGE', 'PHONE_OK', 'PHONE_CHANGE'].includes(payload)) return notify.summaryMessage(client.id);
  return null;
}

module.exports = { parseWant, parsePrice, handleComment, handleMessage, handlePostback };
