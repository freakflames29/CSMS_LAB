import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { chargerRepo } from '../db/repositories.js';
import type { OcppVersion } from '../types.js';
import {
  emitChargerStatus,
  getAdapter,
  sendCostUpdated,
  sendRemoteStart,
  sendRemoteStop,
  sendSetDefaultTariff,
} from './adapters/base.js';
import './adapters/ocpp16.js';
import './adapters/ocpp201.js';
import './adapters/ocpp21.js';
import { connectionRegistry, logOcppFrame } from './registry.js';
import { OcppRpcError, type ChargePointConnection } from './types.js';

export {
  connectionRegistry,
  sendCostUpdated,
  sendRemoteStart,
  sendRemoteStop,
  sendSetDefaultTariff,
};

const SUPPORTED_PROTOCOLS = ['ocpp2.1', 'ocpp2.0.1', 'ocpp1.6'] as const;
type SupportedSubprotocol = (typeof SUPPORTED_PROTOCOLS)[number];

const HEARTBEAT_INTERVAL_MS = 30_000;

function subprotocolToVersion(subprotocol: string): OcppVersion | undefined {
  switch (subprotocol) {
    case 'ocpp2.1':
      return '2.1';
    case 'ocpp2.0.1':
      return '2.0.1';
    case 'ocpp1.6':
      return '1.6';
    default:
      return undefined;
  }
}

function parseChargePointIdFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const match = /^\/ocpp\/([^/]+)$/.exec(parsed.pathname);
    if (!match || !match[1]) return null;
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

function selectSupportedSubprotocol(
  request: IncomingMessage
): SupportedSubprotocol | null {
  const header = request.headers['sec-websocket-protocol'];
  if (!header) return null;
  const rawList = Array.isArray(header) ? header.join(',') : header;
  const requested = new Set(
    rawList
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  for (const candidate of SUPPORTED_PROTOCOLS) {
    if (requested.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

async function handleIncomingFrame(
  conn: ChargePointConnection,
  rawText: string
): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    if (conn.ws.readyState === WebSocket.OPEN) {
      connectionRegistry.sendFrame(
        conn,
        [4, '', 'FormationViolation', 'Invalid JSON payload', {}],
        'FormationViolation'
      );
    }
    return;
  }

  if (!Array.isArray(parsed) || parsed.length < 3) {
    if (conn.ws.readyState === WebSocket.OPEN) {
      connectionRegistry.sendFrame(
        conn,
        [4, '', 'FormationViolation', 'OCPP-J frame must be a JSON array', {}],
        'FormationViolation'
      );
    }
    return;
  }

  const messageType = parsed[0];
  const messageId = typeof parsed[1] === 'string' ? parsed[1] : String(parsed[1] ?? '');

  if (messageType === 2) {
    // CALL: [2, messageId, action, payload]
    const action = typeof parsed[2] === 'string' ? parsed[2] : '';
    const payload = asRecord(parsed[3]);

    logOcppFrame({
      chargePointId: conn.chargePointId,
      ocppVersion: conn.protocolVersion,
      direction: 'IN',
      messageType: 2,
      messageId,
      action: action || 'Unknown',
      payload,
    });

    if (!action) {
      connectionRegistry.sendFrame(
        conn,
        [4, messageId, 'FormationViolation', 'Missing action in CALL frame', {}],
        'FormationViolation'
      );
      return;
    }

    try {
      const adapter = getAdapter(conn.protocolVersion);
      const responsePayload = await adapter.handleCall(
        {
          chargePointId: conn.chargePointId,
          protocolVersion: conn.protocolVersion,
        },
        action,
        payload
      );

      if (conn.ws.readyState === WebSocket.OPEN) {
        connectionRegistry.sendFrame(conn, [3, messageId, responsePayload], action);
      }
    } catch (err) {
      const rpcErr =
        err instanceof OcppRpcError
          ? err
          : new OcppRpcError(
              'InternalError',
              err instanceof Error ? err.message : 'Internal server error'
            );

      if (conn.ws.readyState === WebSocket.OPEN) {
        connectionRegistry.sendFrame(
          conn,
          [4, messageId, rpcErr.code, rpcErr.message, rpcErr.details],
          action
        );
      }
    }
    return;
  }

  if (messageType === 3) {
    // CALLRESULT: [3, messageId, payload]
    const payload = asRecord(parsed[2]);
    const action =
      connectionRegistry.getPendingAction(conn.chargePointId, messageId) ??
      'CALLRESULT';

    logOcppFrame({
      chargePointId: conn.chargePointId,
      ocppVersion: conn.protocolVersion,
      direction: 'IN',
      messageType: 3,
      messageId,
      action,
      payload,
    });

    connectionRegistry.resolveCall(conn.chargePointId, messageId, payload);
    return;
  }

  if (messageType === 4) {
    // CALLERROR: [4, messageId, errorCode, errorDescription, errorDetails]
    const errorCode =
      typeof parsed[2] === 'string' ? parsed[2] : 'GenericError';
    const errorDescription =
      typeof parsed[3] === 'string' ? parsed[3] : '';
    const errorDetails = asRecord(parsed[4]);
    const action =
      connectionRegistry.getPendingAction(conn.chargePointId, messageId) ??
      'CALLERROR';

    logOcppFrame({
      chargePointId: conn.chargePointId,
      ocppVersion: conn.protocolVersion,
      direction: 'IN',
      messageType: 4,
      messageId,
      action,
      payload: { errorCode, errorDescription, errorDetails },
    });

    connectionRegistry.rejectCall(
      conn.chargePointId,
      messageId,
      errorCode,
      errorDescription,
      errorDetails
    );
    return;
  }

  if (messageType === 5) {
    // CALLRESULTERROR (OCPP 2.1 only): [5, messageId, errorCode, errorDescription, errorDetails]
    const errorCode =
      typeof parsed[2] === 'string' ? parsed[2] : 'GenericError';
    const errorDescription =
      typeof parsed[3] === 'string' ? parsed[3] : '';
    const errorDetails = asRecord(parsed[4]);

    logOcppFrame({
      chargePointId: conn.chargePointId,
      ocppVersion: conn.protocolVersion,
      direction: 'IN',
      messageType: 5,
      messageId,
      action: 'CALLRESULTERROR',
      payload: { errorCode, errorDescription, errorDetails },
    });

    if (conn.protocolVersion !== '2.1') {
      console.warn(
        `[OCPP] Received CALLRESULTERROR [5] on non-2.1 connection ${conn.chargePointId} (${conn.protocolVersion})`
      );
    } else {
      console.error(
        `[OCPP 2.1] CALLRESULTERROR from ${conn.chargePointId} (id=${messageId}): ${errorCode} - ${errorDescription}`,
        errorDetails
      );
    }
    return;
  }

  if (messageType === 6) {
    // SEND (OCPP 2.1 only): [6, messageId, action, payload] -> unconfirmed, NO response!
    const action = typeof parsed[2] === 'string' ? parsed[2] : 'UnknownSend';
    const payload = asRecord(parsed[3]);

    logOcppFrame({
      chargePointId: conn.chargePointId,
      ocppVersion: conn.protocolVersion,
      direction: 'IN',
      messageType: 6,
      messageId,
      action,
      payload,
    });

    if (conn.protocolVersion !== '2.1') {
      console.warn(
        `[OCPP] Ignoring SEND [6] frame (${action}) on non-2.1 connection ${conn.chargePointId}`
      );
      return;
    }

    try {
      const adapter = getAdapter(conn.protocolVersion);
      if (adapter.handleSend) {
        await adapter.handleSend(
          {
            chargePointId: conn.chargePointId,
            protocolVersion: conn.protocolVersion,
          },
          action,
          payload
        );
      }
    } catch (err) {
      console.error(
        `[OCPP 2.1] Error handling SEND ${action} from ${conn.chargePointId}:`,
        err
      );
    }
    return;
  }

  if (conn.ws.readyState === WebSocket.OPEN) {
    connectionRegistry.sendFrame(
      conn,
      [
        4,
        messageId,
        'FormatViolation',
        `Unsupported OCPP messageTypeId: ${String(messageType)}`,
        {},
      ],
      'FormatViolation'
    );
  }
}

export function setupOcppGateway(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols(protocols: Set<string>): SupportedSubprotocol | false {
      for (const candidate of SUPPORTED_PROTOCOLS) {
        if (protocols.has(candidate)) {
          return candidate;
        }
      }
      return false;
    },
  });

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const chargePointId = parseChargePointIdFromUrl(request.url);
    if (!chargePointId) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const negotiated = selectSupportedSubprotocol(request);
    if (!negotiated) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, chargePointId);
    });
  });

  wss.on(
    'connection',
    (ws: WebSocket, _request: IncomingMessage, chargePointId: string) => {
      const protocolVersion = subprotocolToVersion(ws.protocol);
      if (!protocolVersion) {
        ws.close(1002, 'Unsupported OCPP subprotocol');
        return;
      }

      const conn = connectionRegistry.register(
        chargePointId,
        protocolVersion,
        ws
      );

      const existingCharger = chargerRepo.getByChargePointId(chargePointId);
      if (existingCharger) {
        const updated = chargerRepo.updateConnectionStatus(
          chargePointId,
          true,
          protocolVersion
        );
        if (updated) {
          emitChargerStatus(updated);
        }
      }

      ws.on('pong', () => {
        conn.isAlive = true;
        const updated = chargerRepo.updateHeartbeat(chargePointId);
        if (updated) {
          emitChargerStatus(updated);
        }
      });

      ws.on('message', (data) => {
        const rawText =
          typeof data === 'string'
            ? data
            : Buffer.isBuffer(data)
              ? data.toString('utf8')
              : Array.isArray(data)
                ? Buffer.concat(data).toString('utf8')
                : Buffer.from(data).toString('utf8');

        void handleIncomingFrame(conn, rawText).catch((err) => {
          console.error(
            `[OCPP] Unhandled error processing frame from ${chargePointId}:`,
            err
          );
        });
      });

      ws.on('close', () => {
        const removed = connectionRegistry.unregister(chargePointId, ws);
        if (removed) {
          const updated = chargerRepo.updateConnectionStatus(chargePointId, false);
          if (updated) {
            emitChargerStatus(updated);
          }
        }
      });

      ws.on('error', (err) => {
        console.error(`[OCPP] WebSocket error for ${chargePointId}:`, err);
      });
    }
  );

  const pingInterval = setInterval(() => {
    for (const conn of connectionRegistry.getAllConnections()) {
      if (conn.ws.readyState !== WebSocket.OPEN) continue;
      if (!conn.isAlive) {
        conn.ws.terminate();
        continue;
      }
      conn.isAlive = false;
      try {
        conn.ws.ping();
      } catch {
        conn.ws.terminate();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  pingInterval.unref();

  const cleanup = () => clearInterval(pingInterval);
  wss.on('close', cleanup);
  server.on('close', cleanup);

  return wss;
}
