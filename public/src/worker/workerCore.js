/**
 * workerCore.js — Pure worker logic for the transport SharedWorker/WebWorker.
 *
 * Decouples the message protocol from the host glue (self.onconnect /
 * self.onmessage). A worker entry point creates: core with a real socket factory
 * and the worker `post` bridge; unit tests drive `handleCommand` directly and
 * observe forwarded events.
 *
 * Inbound server events, lifecycle events, and binary frames are forwarded to
 * the main thread via `post({ kind:'event'|'binary', ... })`.
 */
import { createEventBus } from './eventBus.js';
import { createTransport } from './transport.js';

export function createWorkerCore({ createSocket = null, post = () => {} } = {}) {
  const bus = createEventBus({
    onEmit: (type, payload) => {
      // Heartbeat frames are internal; never forward them.
      if (type === 'ping' || type === 'pong') return;
      post({ kind: 'event', type, payload });
    },
  });

  const transport = createTransport({
    createSocket: createSocket
      ? createSocket
      : () => {
          throw new Error('createSocket is required in the browser worker host');
        },
    bus,
    onBinary: frame =>
      post({
        kind: 'binary',
        frame: {
          channelId: frame.channelId,
          sessionTabId: frame.sessionTabId,
          data: Array.from(frame.payload),
        },
      }),
  });

  function handleCommand(cmd) {
    switch (cmd.type) {
      case 'connect':
        transport.open();
        return { type: 'ack', ok: true };
      case 'close':
        transport.close();
        return { type: 'ack', ok: true };
      case 'send':
        if (!transport.sendMessage(cmd.msg.type, cmd.msg.payload)) {
          return { type: 'ack', ok: false, error: 'not connected' };
        }
        return { type: 'ack', ok: true };
      case 'send_binary': {
        const bytes = cmd.data instanceof Uint8Array ? cmd.data : new Uint8Array(cmd.data);
        if (!transport.sendBinary(cmd.channel, cmd.id, bytes)) {
          return { type: 'ack', ok: false, error: 'not connected' };
        }
        return { type: 'ack', ok: true };
      }
      default:
        return { type: 'ack', ok: false, error: `unknown command ${cmd.type}` };
    }
  }

  return {
    handleCommand,
    dispose() {
      transport.close();
    },
  };
}
