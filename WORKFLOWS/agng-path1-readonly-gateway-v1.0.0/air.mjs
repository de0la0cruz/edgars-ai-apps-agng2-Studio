import { createGateway } from './gateway.mjs';

// Air's 8790/8791 are already owned by S9; never replace or stop that service.
if (process.argv.length !== 2) throw Error('no_arguments_allowed');
const server = createGateway();
server.listen(18790, '127.0.0.1', () => console.log('READ_ONLY_GATEWAY loopback=127.0.0.1:18790 upstream=127.0.0.1:26657'));
server.on('error', () => { console.error('GATEWAY_LISTENER_FAILURE'); process.exitCode = 1; });
const stop = () => { server.close(); server.closeAllConnections(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
