// TCP forwarder that exposes the Velxio backend (:8001) only on loopback and
// the primary container interface (eth0, attached to $CLOUD_NETWORK by sim.sh),
// while uvicorn itself binds strictly to 127.0.0.1:18001.
//
// Because this listener never binds to the secondary $SIM_NETWORK interface
// (eth1), agent containers on $SIM_NETWORK cannot reach :8001 (/api/compile,
// emulator WebSockets, etc.) and must go through server.mjs on :8080.

import net from 'node:net';
import os from 'node:os';

const LISTEN_PORT = Number(process.env.EMBEDGYM_BACKEND_PORT || 8001);
const UPSTREAM_HOST = '127.0.0.1';
const UPSTREAM_PORT = Number(process.env.EMBEDGYM_BACKEND_UPSTREAM_PORT || 18001);
const ALLOWED_IFACE = process.env.EMBEDGYM_BACKEND_IFACE || 'eth0';

function getBindHosts() {
  const hosts = new Set(['127.0.0.1']);
  const ifaces = os.networkInterfaces();
  for (const addr of ifaces[ALLOWED_IFACE] ?? []) {
    if (addr.family === 'IPv4' && !addr.internal) {
      hosts.add(addr.address);
    }
  }
  return [...hosts];
}

function startListener(host) {
  const server = net.createServer((client) => {
    const upstream = net.connect({ host: UPSTREAM_HOST, port: UPSTREAM_PORT });
    client.pipe(upstream);
    upstream.pipe(client);
    const closeBoth = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('error', closeBoth);
    upstream.on('error', closeBoth);
  });
  server.listen(LISTEN_PORT, host, () => {
    console.log(`backend proxy listening on ${host}:${LISTEN_PORT} -> ${UPSTREAM_HOST}:${UPSTREAM_PORT}`);
  });
  return server;
}

const servers = getBindHosts().map(startListener);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const s of servers) s.close();
    process.exit(0);
  });
}
