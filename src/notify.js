const { db, now } = require('./db');
const { money, hour, dateTime } = require('./format');
const lives = require('./lives');
const clients = require('./clients');
const orders = require('./orders');
const channels = require('./channels');
const T = require('./texts');

const PAY = { title: 'Pagar', payload: 'PAGAR' };
const SUMMARY = { title: 'Mi pedido', payload: 'RESUMEN' };
const CANCEL = { title: 'Cancelar pedido', payload: 'CANCELAR' };

function canPay(clientId) {
  const c = clients.get(clientId);
  if (!c || c.status !== 'normal') return false;
  return !db.prepare(`SELECT 1 FROM charges c JOIN orders o ON o.id=c.order_id
    WHERE o.client_id=? AND c.status IN ('creating','pending','uncertain') LIMIT 1`).get(clientId);
}
const btns = (clientId) => (canPay(clientId) ? [PAY, SUMMARY, CANCEL] : [SUMMARY]);

function thresholdText(live) {
  const v = live.threshold_value;
  if (live.threshold_type === 'amount') return `${money(v)} o más en total`;
  if (live.threshold_type === 'items') return `${v} productos distintos o más`;
  return `${v} piezas o más`;
}

function ruleLine(order, live, client) {
  if (live.status === 'closed') return `Tienes hasta las ${hour(orders.deadline(order, live))} para pagar.`;
  if (order.tier === 'priority') {
    const why = orders.priorityReason(order, live, client);
    if (why === 'vip' || why === 'score') return 'Por ser cliente frecuente, te guardamos tu pedido hasta el cierre de la venta.';
    return 'Te guardamos tu pedido hasta el cierre de la venta.';
  }
  return `Apartado hasta las ${hour(orders.deadline(order, live))}. Si llevas ${thresholdText(live)}, te lo guardamos hasta el cierre de la venta.`;
}

function linesText(ls) {
  return ls.map((l) => `• #${l.code} ${l.name} x${l.qty} — ${money(l.qty * l.price)}`).join('\n');
}

function summaryMessage(clientId) {
  const client = clients.get(clientId);
  const liveIds = db.prepare("SELECT DISTINCT live_id FROM orders WHERE client_id=? AND status='open' ORDER BY live_id DESC").all(clientId).map((r) => r.live_id);
  const parts = [];
  let payable = false;
  for (const liveId of liveIds) {
    const s = orders.summaryData(clientId, liveId);
    for (const o of s.open) {
      parts.push(`${linesText(o.lines)}\nTotal: ${money(o.total)}`);
      if (o.charge) parts.push(`Tienes un cobro activo hasta las ${hour(o.charge.expires_at)}. Revisa la app de tu banco.`);
      else {
        parts.push(ruleLine(o, s.live, client));
        payable = true;
      }
    }
  }
  if (!parts.length) return { text: 'Aún no tienes piezas apartadas. Para pedir, comenta en la publicación o el live: QUIERO #código, o QUIERO 2 #código para dos piezas.' };
  if (client.status === 'suspect') parts.push('No pudimos generar más cobros para este pedido; contacta a la tienda.');
  return { text: '🧾 Tu pedido\n' + parts.join('\n\n'), buttons: payable && canPay(clientId) ? [PAY, SUMMARY, CANCEL] : [SUMMARY] };
}

function holdMessage(results, client) {
  const out = [];
  let any = false;
  let order = null;
  let live = null;
  let upgraded = false;
  for (const r of results) {
    if (r.error === 'code') out.push(`No encontré el #${r.code}. En esta venta van: ${r.codes.map((c) => '#' + c).join(', ') || 'ninguno todavía'}.`);
    else if (r.error === 'max') out.push(`Llegaste al máximo de ${r.max} piezas apartadas sin pagar. Paga tu pedido para seguir apartando.`);
    else if (r.error) out.push('No pudimos apartar esa pieza, intenta de nuevo.');
    else {
      if (r.got > 0) {
        any = true;
        order = r.order;
        out.push(`✅ Apartado: ${r.item.name} (#${r.item.code}) x${r.got} — ${money(r.got * r.item.price)}`);
        if (r.waitQty > 0) out.push(`Del #${r.item.code} ya no quedaban más; te anoté ${r.waitQty} en lista de espera.`);
      } else if (r.waitQty > 0) {
        out.push(`😕 Se agotó el #${r.item.code} (${r.item.name}). Te anoté en la lista de espera; si se libera, te aviso.`);
      }
      if (r.capped) out.push('Ajustamos la cantidad al máximo de piezas sin pagar.');
      if (r.tierChange && r.tierChange.changed) {
        live = lives.get(r.order.live_id);
        if (r.tierChange.tier === 'priority') {
          upgraded = true;
          out.push('🎉 Con eso, te guardamos tu pedido hasta el cierre de la venta.');
        }
      }
    }
  }
  if (any && order) {
    order = orders.get(order.id);
    live = lives.get(order.live_id);
    out.push(`Llevas ${money(orders.total(order.id))} en este pedido.${upgraded ? '' : ' ' + ruleLine(order, live, client)}`);
    return { text: out.join('\n'), buttons: btns(client.id) };
  }
  return { text: out.join('\n'), buttons: [SUMMARY] };
}

const send = (clientId, msg) => channels.send(clientId, msg);

module.exports = {
  canPay,
  PAY,
  CANCEL,
  btns,
  SUMMARY,
  summaryMessage,
  holdMessage,
  ruleLine,
  closingSummary(clientId, liveId) {
    const s = orders.summaryData(clientId, liveId);
    if (!s.open.length) return;
    const m = summaryMessage(clientId);
    m.text = '📺 Terminó la venta. ' + m.text + '\n\nYa no tomo pedidos nuevos: solo te ayudo a pagar lo que apartaste. Para otros pedidos, escríbele directamente a la tienda.';
    send(clientId, m);
  },
  fromWaitlist(clientId, r) {
    const o = orders.get(r.order.id);
    send(clientId, { text: `🎉 Se liberó el #${r.item.code} (${r.item.name}) y ya es tuyo: x${r.got}. ${ruleLine(o, lives.get(o.live_id), clients.get(clientId))}`, buttons: btns(clientId) });
  },
  cancelled(clientId) {
    send(clientId, { text: T.t('cancelado') });
  },
  itemCancelled(clientId) {
    const m = summaryMessage(clientId);
    m.text = 'La tienda quitó una pieza de tu pedido.\n\n' + m.text;
    send(clientId, m);
  },
  expired(clientId) {
    send(clientId, { text: T.t('plazo_vencido') });
  },
  suspect(clientId) {
    send(clientId, { text: 'No pudimos generar más cobros para este pedido; contacta a la tienda.' });
  },
  chargeExpired(clientId, orderId) {
    const o = orders.get(orderId);
    if (orders.deadline(o) <= now()) return;
    const d = orders.deadline(o);
    const until = Number.isFinite(d) ? `hasta las ${hour(d)}` : 'hasta el cierre de la venta';
    send(clientId, { text: `Tu cobro venció sin pagarse, pero tu pedido sigue apartado ${until}. Si quieres, te lo enviamos de nuevo.`, buttons: btns(clientId) });
  },
  paid(clientId, orderId, charge, flagged) {
    const ls = orders.lines(orderId);
    const date = charge.date_paid ? charge.date_paid * 1000 : charge.paid_at;
    const ev = [`Monto: ${money(charge.amount)}`, `Fecha: ${dateTime(date)}`, `Clave de rastreo: ${charge.tracking_key || 'en proceso'}`, `Operación: ${charge.pey_tx || charge.id}`];
    let text = `${T.t('pago_confirmado')}\n\n${linesText(ls)}\n\nEvidencia del pago:\n${ev.join('\n')}\n\nPuedes verificarlo en el CEP de Banxico con la clave de rastreo.`;
    if (flagged) text += '\n\nAlguna pieza ya no estaba disponible; la tienda se pondrá en contacto contigo.';
    send(clientId, { text, buttons: [SUMMARY], paid: true });
  },
};
