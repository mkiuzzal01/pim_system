import { io, Socket } from 'socket.io-client';

type SocketNamespace = 'imports' | 'exports';

export function createAuthenticatedSocket(namespace: SocketNamespace): Socket {
  const isDev =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  const baseUrl = isDev ? 'http://localhost:3000' : window.location.origin;
  const token = localStorage.getItem('access_token');

  return io(`${baseUrl}/${namespace}`, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
  });
}
