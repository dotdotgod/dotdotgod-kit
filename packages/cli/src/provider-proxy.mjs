import { addAbortListener, once } from 'node:events';
import { request } from 'node:https';
import { connect, isIP } from 'node:net';
import { Readable } from 'node:stream';
import tls from 'node:tls';
import { SocksClient } from 'socks';

function parseProxy(proxy, field) {
  const parts = typeof proxy === 'string' && /^socks5h:\/\/(127(?:\.\d{1,3}){3}|\[::1\]):(\d{1,5})\/?$/.exec(proxy);
  const host = parts?.[1]?.replace(/^\[|\]$/g, '');
  const port = Number(parts?.[2]);
  if (!host || !isIP(host) || !(port > 0 && port <= 65535)) {
    throw new Error(`${field} must be a credentials-free socks5h:// loopback IP URL with an explicit port.`);
  }
  return { host, port, type: 5 };
}

export function validateProviderProxy(proxy, baseUrl, field) {
  const { host, port } = parseProxy(proxy, field);
  if (URL.parse(baseUrl)?.protocol !== 'https:') throw new Error(`${field} requires an HTTPS provider URL.`);
  return `socks5h://${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
}

export async function withProviderResponse(url, options, proxy, read) {
  if (proxy === undefined) return read(await fetch(url, options));

  const target = new URL(url);
  const server = parseProxy(proxy, 'Provider proxy');
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('Provider proxy requires an HTTPS URL without credentials.');
  const { signal, method, headers, body } = options;
  signal.throwIfAborted();
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const socket = connect({ host: server.host, port: server.port });
  const abort = addAbortListener(signal, () => socket.destroy());
  try {
    let response;
    try {
      await once(socket, 'connect', { signal });
      await SocksClient.createConnection({
        command: 'connect', proxy: server, existing_socket: socket,
        // Hand the destination name to SOCKS rather than resolving it locally.
        destination: { host, port: Number(target.port || 443) },
      });
      signal.throwIfAborted();
      response = await new Promise((resolve, reject) => {
        const req = request(target, {
          method, signal,
          headers: { ...headers, 'content-length': Buffer.byteLength(body) },
          createConnection: () => tls.connect({
            socket, host, servername: isIP(host) ? undefined : host, rejectUnauthorized: true,
          }),
        }, resolve);
        req.once('error', reject);
        req.end(body);
      });
    } catch {
      signal.throwIfAborted();
      throw new Error('Proxied provider request failed.');
    }
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) throw new Error('Proxied provider redirects are not allowed.');
    const stream = [204, 205, 304].includes(response.statusCode) ? null : Readable.toWeb(response, {
      strategy: { highWaterMark: response.readableHighWaterMark, size: chunk => chunk.byteLength },
    });
    return await read(new Response(stream, { status: response.statusCode }));
  } finally {
    abort[Symbol.dispose]();
    socket.destroy();
  }
}
