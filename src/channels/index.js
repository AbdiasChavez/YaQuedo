const { db, now } = require('../db');
const { bus } = require('../bus');

function simPush(clientId, dir, msg) {
  const r = db.prepare('INSERT INTO sim_messages(client_id,dir,body,created_at) VALUES(?,?,?,?)').run(clientId, dir, JSON.stringify(msg), now());
  bus.emit('sim:' + clientId, { id: r.lastInsertRowid, dir, ...msg, at: now() });
}

async function send(clientId, msg) {
  const c = db.prepare('SELECT * FROM clients WHERE id=?').get(clientId);
  if (!c || c.status === 'blocked') return;
  try {
    if (c.channel === 'sim') return simPush(clientId, 'bot', msg);
    if (c.channel === 'messenger') return await require('./messenger').send(c.ext_id, msg);
  } catch (e) {
    console.error('send error', c.channel, e.message);
  }
}

module.exports = { send, simPush };
