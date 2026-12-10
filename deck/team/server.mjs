// STUB for the tests-first step only: answers 501 to everything so the approved tests fail on their
// assertions, not on a missing module. The implementation replaces this file.
import { createServer } from 'node:http';

export async function startTeamServer({ host = '127.0.0.1', port = 0 } = {}) {
  const server = createServer((req, res) => {
    res.writeHead(501, { 'content-type': 'application/json' });
    res.end('{"error":"not implemented"}');
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  const { port: bound } = server.address();
  return { port: bound, url: `http://${host}:${bound}`, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}
