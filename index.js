'use strict';
// Minimal VLESS-over-WebSocket server, zero dependencies.
// Listens on 0.0.0.0:SERVER_PORT (or PORT), default 8080.
// Set VLESS_UUID to your own UUID; the server refuses to start without one.
const http = require('http');
const net = require('net');
const crypto = require('crypto');

const UUID_BUF = Buffer.from(
  (process.env.VLESS_UUID || '').replace(/-/g, '').toLowerCase(),
  'hex'
);
if (!process.env.VLESS_UUID) { console.error('VLESS_UUID env var is required'); process.exit(1); }
const PORT = parseInt(process.env.SERVER_PORT || process.env.PORT || '8080', 10);
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(opcode, data) {
  const len = data.length;
  let head;
  if (len < 126) {
    head = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, data]);
}

function handleWS(socket) {
  let buf = Buffer.alloc(0);
  let streamBuf = Buffer.alloc(0);
  let remote = null;
  let remoteReady = false;
  let pending = [];
  let dead = false;

  function cleanup() {
    if (dead) return;
    dead = true;
    try { socket.destroy(); } catch (e) {}
    if (remote) { try { remote.destroy(); } catch (e) {} }
  }

  function sendWS(data) {
    if (dead) return;
    try { socket.write(encodeFrame(2, data)); } catch (e) { cleanup(); }
  }

  function onStreamData(data) {
    if (dead) return;
    if (remote) {
      if (remoteReady) { try { remote.write(data); } catch (e) { cleanup(); } }
      else pending.push(data);
      return;
    }
    streamBuf = Buffer.concat([streamBuf, data]);
    if (streamBuf.length < 18) return;
    const version = streamBuf[0];
    if (!streamBuf.slice(1, 17).equals(UUID_BUF)) { cleanup(); return; }
    const optLen = streamBuf[17];
    const off = 18 + optLen;
    if (streamBuf.length < off + 4) return;
    const cmd = streamBuf[off];
    if (cmd !== 1) { cleanup(); return; } // TCP only
    const port = streamBuf.readUInt16BE(off + 1);
    const atype = streamBuf[off + 3];
    let host, headerLen;
    if (atype === 1) {
      if (streamBuf.length < off + 8) return;
      host = Array.from(streamBuf.slice(off + 4, off + 8)).join('.');
      headerLen = off + 8;
    } else if (atype === 2) {
      if (streamBuf.length < off + 5) return;
      const dlen = streamBuf[off + 4];
      if (streamBuf.length < off + 5 + dlen) return;
      host = streamBuf.slice(off + 5, off + 5 + dlen).toString('utf8');
      headerLen = off + 5 + dlen;
    } else if (atype === 3) {
      if (streamBuf.length < off + 20) return;
      const b = streamBuf.slice(off + 4, off + 20);
      const parts = [];
      for (let i = 0; i < 16; i += 2) parts.push(b.readUInt16BE(i).toString(16));
      host = parts.join(':');
      headerLen = off + 20;
    } else { cleanup(); return; }

    const firstPayload = streamBuf.slice(headerLen);
    streamBuf = Buffer.alloc(0);

    remote = net.connect(port, host);
    remote.on('connect', () => {
      remoteReady = true;
      sendWS(Buffer.from([version, 0]));
      if (firstPayload.length) remote.write(firstPayload);
      for (const p of pending) remote.write(p);
      pending = [];
    });
    remote.on('data', (d) => sendWS(d));
    remote.on('error', cleanup);
    remote.on('close', cleanup);
  }

  socket.on('data', (chunk) => {
    if (dead) return;
    buf = Buffer.concat([buf, chunk]);
    while (true) {
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < off + 2) return;
        len = buf.readUInt16BE(off); off += 2;
      } else if (len === 127) {
        if (buf.length < off + 8) return;
        const big = buf.readBigUInt64BE(off); off += 8;
        if (big > BigInt(32 * 1024 * 1024)) { cleanup(); return; }
        len = Number(big);
      }
      let maskKey = null;
      if (masked) {
        if (buf.length < off + 4) return;
        maskKey = buf.slice(off, off + 4); off += 4;
      }
      if (buf.length < off + len) return;
      let payload = buf.slice(off, off + len);
      buf = buf.slice(off + len);
      if (masked && maskKey) {
        const out = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) out[i] = payload[i] ^ maskKey[i & 3];
        payload = out;
      }
      if (opcode === 8) { cleanup(); return; }
      if (opcode === 9) {
        try { socket.write(encodeFrame(10, payload)); } catch (e) {}
        continue;
      }
      if (opcode === 10) continue;
      onStreamData(payload);
      if (dead) return;
    }
  });
  socket.on('error', cleanup);
  socket.on('close', cleanup);
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!DOCTYPE html><html><head><title>Welcome</title></head><body><h1>It works!</h1><p>Server is running.</p></body></html>');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  socket.setNoDelay(true);
  handleWS(socket);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('listening on 0.0.0.0:' + PORT);
});
