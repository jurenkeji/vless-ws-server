# vless-ws-server

A minimal [VLESS](https://github.com/XTLS/Xray-core)-over-WebSocket server in a
single Node.js file, with **zero dependencies** — no `npm install`, no build
step. It exists for one situation: cheap or free Node.js hosting panels
(Pterodactyl-style containers, free app platforms) that give you a single
allocated port and no shell, no root, and no way to install Xray/sing-box —
but do let you run a Node.js app.

Born in production: this exact code runs on two such free hosting platforms
as a personal backup node, verified end to end with real clients.

## Features

- Single file (`index.js`, ~180 lines), Node.js standard library only
- VLESS TCP forwarding over WebSocket (IPv4, domain, and IPv6 targets)
- WebSocket framing implemented by hand: masking, ping/pong, 16/64-bit lengths
- Plain HTTP requests get a harmless "It works!" page, so the app looks like
  an ordinary web service to health checks
- Reads `SERVER_PORT` / `PORT` from the environment, as hosting panels expect

## Usage

```bash
VLESS_UUID=<your-uuid> node index.js
# optional: SERVER_PORT=8080 (default) or PORT=8080
```

Generate a UUID with `uuidgen` or any online generator, and keep it secret —
it is the only credential. The server refuses to start without `VLESS_UUID`.

On a hosting panel: upload `index.js` (and `package.json`), set the startup
file to `index.js`, and add `VLESS_UUID` as an environment variable if the
panel supports it.

## Client configuration

Any VLESS client (Xray, sing-box, Shadowrocket, v2rayN, Clash Meta, …):

```
vless://<your-uuid>@<host>:<port>?encryption=none&security=none&type=ws&host=<host>&path=%2F#vless-ws
```

Note `security=none`: this server speaks plain WebSocket without TLS, because
the target hosting panels typically expose a bare allocated port. Treat it as
a backup/transport node, not a primary one. If your platform terminates TLS
in front of the app (many PaaS do), use `security=tls` on the client instead
and the same server works unchanged.

## Limitations

- TCP only (no UDP / XUDP)
- No TLS termination in-process (see above)
- Single UUID, no multi-user management, no traffic statistics
- No `flow` (XTLS Vision) support — plain VLESS over WS

## 中文说明

单文件、零依赖的 VLESS-over-WebSocket 服务端，专为只有单个分配端口、没有
SSH/root、装不了 Xray 的免费 Node.js 托管面板而写。已在两个免费托管平台
真实部署并端到端验证。用法：设置环境变量 `VLESS_UUID` 后 `node index.js`
即可；客户端用上面的 vless:// 链接格式。注意无 TLS，定位是备用节点。

## License

MIT
