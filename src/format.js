const { tz } = require('./config');

const money = (n) => '$' + Number(n || 0).toFixed(2);

function hour(ms) {
  if (!Number.isFinite(ms)) return 'el cierre de la venta';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(ms).map((p) => [p.type, p.value]));
  return `${parts.hour}:${parts.minute} ${parts.dayPeriod.toLowerCase()}`;
}

const dateTime = (ms) => new Intl.DateTimeFormat('es-MX', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric' }).format(ms) + ', ' + hour(ms);

module.exports = { money, hour, dateTime };
