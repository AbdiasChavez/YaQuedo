const { setting, setSetting } = require('./db');

const FIELDS = [
  { key: 'saludo', label: 'Saludo', hint: 'Cuando alguien escribe algo que el bot no reconoce. Después se agregan las instrucciones para pedir. Escribe {nombre} para usar el nombre del cliente.', def: '¡Hola {nombre}! Soy el asistente de la tienda.' },
  { key: 'sin_venta', label: 'Sin venta abierta', hint: 'Cuando alguien pide algo y no hay una venta abierta.', def: 'Ahorita no hay una venta abierta. Solo tomo pedidos mientras la tienda tiene una venta abierta; si necesitas algo, escríbele directamente a la tienda.' },
  { key: 'pedir_direccion', label: 'Pedir dirección', hint: 'Después se agregan el formato de la dirección, un ejemplo y el aviso de privacidad.', def: '📦 ¿A dónde te enviamos tu pedido?' },
  { key: 'pedir_celular', label: 'Pedir celular', hint: 'Se pide para enviar el cobro CoDi.', def: '📱 Escribe tu celular de 10 dígitos, por ejemplo 971 123 4567. Ahí te llega el cobro CoDi, en la app de tu banco.' },
  { key: 'cobro_enviado', label: 'Cobro enviado', hint: 'Antes de esto se agregan el monto, el celular y la hora límite del cobro.', def: 'En cuanto se confirme, te aviso aquí con la evidencia del pago.' },
  { key: 'pago_confirmado', label: 'Pago confirmado', hint: 'Después se agregan las piezas pagadas y la evidencia del pago.', def: '✅ ¡Ya quedó! Tu pago se confirmó.' },
  { key: 'plazo_vencido', label: 'Plazo vencido', hint: 'Cuando el cliente no paga a tiempo y sus piezas se liberan.', def: '⌛ Se venció tu plazo de pago y tus piezas se liberaron. Si aún las quieres, vuelve a pedirlas mientras la venta siga abierta.' },
  { key: 'cancelado', label: 'Apartado cancelado', hint: 'Cuando cancelas un apartado y elegiste avisarle al cliente.', def: 'Tu apartado fue cancelado por la tienda.' },
];
const MAX = 300;

const clean = (v) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX);

function all() {
  const saved = setting('bot_texts', {});
  return FIELDS.map((f) => ({ ...f, value: saved[f.key] || f.def }));
}

function t(key) {
  const saved = setting('bot_texts', {});
  return saved[key] || FIELDS.find((f) => f.key === key).def;
}

function save(input) {
  const out = {};
  for (const f of FIELDS) {
    const v = clean(input && input[f.key]);
    if (v && v !== f.def) out[f.key] = v;
  }
  setSetting('bot_texts', out);
}

function greet(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  return t('saludo').replace(/\s?\{nombre\}/g, first ? (m) => (m.startsWith(' ') ? ' ' : '') + first : '');
}

module.exports = { all, t, save, greet, MAX };
