const { EventEmitter } = require('events');

const bus = new EventEmitter();
bus.setMaxListeners(0);

function sse(req, res, channels) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const handlers = channels.map((ch) => {
    const h = (data) => res.write(`event: ${ch.split(':')[0]}\ndata: ${JSON.stringify(data ?? {})}\n\n`);
    bus.on(ch, h);
    return [ch, h];
  });
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    handlers.forEach(([ch, h]) => bus.off(ch, h));
  });
}

module.exports = { bus, sse };
