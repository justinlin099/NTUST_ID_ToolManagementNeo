// Runs with Node.js or Electron's ELECTRON_RUN_AS_NODE=1. No external dependencies.
const net = require('node:net');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { mkdirSync, appendFileSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');

class Simulator {
  constructor(outputDir) {
    this.clients = new Set();
    this.events = [];
    this.online = true;
    this.token = randomBytes(24).toString('hex');
    this.outputDir = outputDir;
    this.timers = new Set();
    if (outputDir) mkdirSync(outputDir, { recursive: true });
    this.server = net.createServer((socket) => {
      socket.on('error', () => {});
      if (!this.online || this.clients.size) {
        socket.destroy();
        return;
      }
      this.clients.add(socket);
      this.log('connected');
      socket.write('STATUS:Ready\r\nSTATUS:Firmware:Neo/1\r\n');
      let pending = '';
      socket.on('data', (chunk) => {
        pending += chunk.toString('utf8');
        if (pending.length > 4096) {
          pending = '';
          return;
        }
        let end;
        while ((end = pending.indexOf('\n')) !== -1) {
          this.log('feedback', pending.slice(0, end).trim());
          pending = pending.slice(end + 1);
        }
      });
      socket.on('close', () => {
        this.clients.delete(socket);
        this.log('disconnected');
      });
    });
    this.web = http.createServer(async (req, res) => {
      const origin = `http://127.0.0.1:${this.web.address().port}`;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const url = new URL(req.url, origin);
      if (
        req.headers.host !== `127.0.0.1:${this.web.address().port}` ||
        url.searchParams.get('token') !== this.token ||
        (req.headers.origin && req.headers.origin !== origin)
      ) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      try {
        if (req.method === 'POST' && url.pathname === '/command') {
          let body = '';
          for await (const part of req) {
            body += part.toString();
            if (body.length > 8192) throw new Error('Command too long');
          }
          const input = req.headers['content-type']?.includes('application/json')
            ? JSON.parse(body)
            : Object.fromEntries(new URLSearchParams(body));
          this.command(input);
          if (req.headers['content-type']?.includes('application/json')) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(this.snapshot()));
          } else {
            res.writeHead(303, { Location: `/?token=${this.token}` });
            res.end();
          }
        } else if (req.method === 'GET' && url.pathname === '/state') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(this.snapshot()));
        } else if (req.method === 'GET' && url.pathname === '/') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(this.page());
        } else {
          res.writeHead(404);
          res.end();
        }
      } catch (error) {
        res.writeHead(400);
        res.end(String(error.message));
      }
    });
  }
  log(type, value = '') {
    const event = { at: new Date().toISOString(), type, value };
    this.events.push(event);
    if (this.events.length > 200) this.events.shift();
    if (this.outputDir)
      appendFileSync(join(this.outputDir, 'events.jsonl'), JSON.stringify(event) + '\n');
  }
  snapshot() {
    return { online: this.online, connected: this.clients.size, events: this.events };
  }
  send(text) {
    if (!this.online || !this.clients.size) throw new Error('新版尚未連接模擬讀卡機');
    for (const socket of this.clients) socket.write(text);
    this.log('sent', text);
  }
  command(input) {
    switch (input.action) {
      case 'scan': {
        const uid = String(input.uid ?? '').toUpperCase();
        if (!/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(uid))
          throw new Error('UID 須為 8、14 或 20 位十六進位');
        if (input.mode === 'split') {
          this.send(uid.slice(0, 3));
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            try {
              this.send(uid.slice(3) + '\r\n');
            } catch {
              /* Disconnected deliberately. */
            }
          }, 80);
          this.timers.add(timer);
        } else this.send(uid + '\r\n' + (input.mode === 'duplicate' ? uid + '\r\n' : ''));
        break;
      }
      case 'malformed':
        this.send('not-a-card\r\n1234567890\r\n');
        break;
      case 'overlong':
        this.send('X'.repeat(5000) + '\n');
        break;
      case 'disconnect':
        this.online = false;
        for (const socket of this.clients) socket.destroy();
        this.log('offline');
        break;
      case 'reconnect':
        this.online = true;
        this.log('online');
        break;
      case 'ready':
        this.send('STATUS:Ready\r\nSTATUS:Firmware:Neo/1\r\n');
        break;
      default:
        throw new Error('不支援的指令');
    }
  }
  async start(port = 43291, webPort = 43290) {
    const listen = (server, port) =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
    await listen(this.server, port);
    try {
      await listen(this.web, webPort);
    } catch (error) {
      await new Promise((done) => this.server.close(done));
      throw error;
    }
    this.connection = {
      streamPort: this.server.address().port,
      controlUrl: `http://127.0.0.1:${this.web.address().port}/?token=${this.token}`,
    };
    if (this.outputDir)
      writeFileSync(
        join(this.outputDir, 'connection.json'),
        JSON.stringify(this.connection, null, 2),
      );
    return this.connection;
  }
  async close() {
    for (const timer of this.timers) clearTimeout(timer);
    for (const socket of this.clients) socket.destroy();
    this.web.closeAllConnections();
    await Promise.all(
      [this.server, this.web].map((server) => new Promise((done) => server.close(done))),
    );
  }
  page() {
    const escape = (value) =>
      String(value).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      );
    const form = (body) =>
      `<form method="post" action="/command?token=${this.token}">${body}</form>`;
    const button = (action, label) =>
      form(`<button name="action" value="${action}">${label}</button>`);
    return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>模擬讀卡機</title>
      <style>body{font:16px "Microsoft JhengHei",sans-serif;background:#f3f4f6;color:#1c2026;max-width:850px;margin:32px auto;padding:0 20px}h1{font-size:26px}section{background:white;padding:24px;border:1px solid #ddd;border-radius:12px;margin:16px 0}input,select,button{font:inherit;padding:10px;border:1px solid #aaa;border-radius:6px}button{cursor:pointer;background:#20252c;color:white}form{display:inline-block;margin:5px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}label{display:block;margin:8px 0}</style>
      <h1>模擬讀卡機</h1><p>連線：${this.clients.size ? '新版已連接' : '等待新版'} ／ ${this.online ? '裝置上線' : '裝置離線'} ／ 127.0.0.1:${this.connection.streamPort}</p>
      <section><h2>刷卡</h2>${form(`<input type="hidden" name="action" value="scan"><label>UID <input name="uid" value="0001ABCD" maxlength="20" required></label><label>傳送方式 <select name="mode"><option value="normal">一般</option><option value="split">分段傳送</option><option value="duplicate">連續重複兩次</option></select></label><button>送出卡片</button>`)}
      <p>學生：0001ABCD　助教：A0B0C0D0　未綁卡：00000001</p></section>
      <section><h2>連線與錯誤資料</h2>${button('disconnect', '模擬拔除')}${button('reconnect', '重新接上')}${button('malformed', '送出錯誤資料')}${button('overlong', '送出過長資料')}${button('ready', '送出 Ready')}<a href="/?token=${this.token}">重新整理</a></section>
      <section><h2>傳送與蜂鳴回覆</h2><pre>${escape(this.events.map((e) => `${e.at} ${e.type} ${JSON.stringify(e.value)}`).join('\n'))}</pre></section></html>`;
  }
}
module.exports = { Simulator };
if (require.main === module) {
  const simulator = new Simulator(resolve(process.argv[2] || 'reader-simulator-output'));
  simulator
    .start()
    .then((info) => console.log(JSON.stringify(info, null, 2)))
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => {
      void simulator.close().then(() => process.exit());
    });
}
