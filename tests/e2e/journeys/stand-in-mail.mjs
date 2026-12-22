// Stand-in for the email provider, on this machine only. It keeps each message in memory so a journey can read
// back what was sent, and refuses (500) any message carrying a marker registered with /__fail.
import { createServer } from 'node:http';

const sent = [];
const failing = new Set();
const text = value =>
  Array.isArray(value)
    ? value.length > 0 && value.every(text)
    : typeof value === 'string' && value.trim() !== '';
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => (raw += chunk));
  req.on('end', () => {
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return json(res, 400, { message: 'not JSON' });
    }
    if (req.url === '/__health') return json(res, 200, { ok: true });
    if (req.url === '/__sent') return json(res, 200, sent);
    if (req.url === '/__fail' || req.url === '/__heal') {
      if (!text(body?.marker)) return json(res, 400, { message: 'no marker' });
    }
    if (req.url === '/__fail') {
      failing.add(body.marker);
      return json(res, 200, { ok: true });
    }
    if (req.url === '/__heal') {
      failing.delete(body.marker);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && req.url === '/emails') {
      if ([...failing].some(marker => raw.includes(marker))) {
        return json(res, 500, {
          statusCode: 500,
          name: 'internal_server_error',
          message: 'stand-in outage',
        });
      }
      if (![body?.from, body?.to, body?.subject, body?.html].every(text)) {
        return json(res, 422, { message: 'not a message' });
      }
      sent.push(body);
      return json(res, 200, { id: `stand-in-${sent.length}` });
    }
    return json(res, 404, { message: 'not part of the stand-in' });
  });
}).listen(Number(process.env.STAND_IN_PORT), '127.0.0.1');
