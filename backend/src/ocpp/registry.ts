import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { ocppLogRepo } from '../db/repositories.js';
import { eventBus } from '../events/eventBus.js';
import type { OcppDirection, OcppMessageType, OcppVersion } from '../types.js';
import type { ChargePointConnection, OcppFrame, PendingCall } from './types.js';
import { OcppRpcError } from './types.js';

const DEFAULT_CALL_TIMEOUT_MS = 15_000;

export function logOcppFrame(input: {
  chargePointId: string;
  ocppVersion: OcppVersion;
  direction: OcppDirection;
  messageType: OcppMessageType;
  messageId: string;
  action: string;
  payload: unknown;
}): void {
  try {
    const serialized =
      typeof input.payload === 'string'
        ? input.payload
        : JSON.stringify(input.payload ?? {});
    const log = ocppLogRepo.insert({
      charge_point_id: input.chargePointId,
      ocpp_version: input.ocppVersion,
      direction: input.direction,
      message_type: input.messageType,
      message_id: input.messageId,
      action: input.action,
      payload: serialized,
    });
    eventBus.emitEvent('ocpp_log', { log });
  } catch (err) {
    console.error(`[OCPP] Failed to persist ocpp_log for ${input.chargePointId}:`, err);
  }
}

export class ConnectionRegistry {
  private readonly connections = new Map<string, ChargePointConnection>();

  register(
    chargePointId: string,
    protocolVersion: OcppVersion,
    ws: WebSocket
  ): ChargePointConnection {
    const existing = this.connections.get(chargePointId);
    if (existing && existing.ws !== ws) {
      this.clearPendingCalls(
        existing,
        new Error(`Charge point ${chargePointId} reconnected; previous socket replaced`)
      );
      try {
        if (
          existing.ws.readyState === WebSocket.OPEN ||
          existing.ws.readyState === WebSocket.CONNECTING
        ) {
          existing.ws.close(1000, 'Replaced by new connection');
        }
      } catch {
        try {
          existing.ws.terminate();
        } catch {
          // ignore close errors on stale socket
        }
      }
    }

    const conn: ChargePointConnection = {
      chargePointId,
      protocolVersion,
      ws,
      connectedAt: new Date(),
      pendingCalls: new Map<string, PendingCall>(),
      isAlive: true,
    };

    this.connections.set(chargePointId, conn);
    return conn;
  }

  unregister(chargePointId: string, ws: WebSocket): boolean {
    const current = this.connections.get(chargePointId);
    if (!current || current.ws !== ws) {
      return false;
    }

    this.clearPendingCalls(
      current,
      new Error(`Charge point ${chargePointId} disconnected`)
    );
    this.connections.delete(chargePointId);
    return true;
  }

  get(chargePointId: string): ChargePointConnection | undefined {
    return this.connections.get(chargePointId);
  }

  isConnected(chargePointId: string): boolean {
    const conn = this.connections.get(chargePointId);
    return Boolean(conn && conn.ws.readyState === WebSocket.OPEN);
  }

  listConnected(): Array<{
    chargePointId: string;
    protocolVersion: OcppVersion;
    connectedAt: string;
  }> {
    return Array.from(this.connections.values())
      .filter((conn) => conn.ws.readyState === WebSocket.OPEN)
      .map((conn) => ({
        chargePointId: conn.chargePointId,
        protocolVersion: conn.protocolVersion,
        connectedAt: conn.connectedAt.toISOString(),
      }));
  }

  getAllConnections(): ChargePointConnection[] {
    return Array.from(this.connections.values());
  }

  sendFrame(
    conn: ChargePointConnection,
    frame: OcppFrame,
    actionForLog: string
  ): void {
    if (conn.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`WebSocket for ${conn.chargePointId} is not open`);
    }

    const [messageType, messageId] = frame;
    let payloadForLog: unknown;
    if (messageType === 2 || messageType === 6) {
      payloadForLog = frame[3];
    } else if (messageType === 3) {
      payloadForLog = frame[2];
    } else {
      payloadForLog = {
        errorCode: frame[2],
        errorDescription: frame[3],
        errorDetails: frame[4],
      };
    }

    logOcppFrame({
      chargePointId: conn.chargePointId,
      ocppVersion: conn.protocolVersion,
      direction: 'OUT',
      messageType,
      messageId,
      action: actionForLog,
      payload: payloadForLog,
    });

    conn.ws.send(JSON.stringify(frame));
  }

  sendCall(
    chargePointId: string,
    action: string,
    payload: Record<string, unknown>,
    timeoutMs: number = DEFAULT_CALL_TIMEOUT_MS
  ): Promise<Record<string, unknown>> {
    const conn = this.connections.get(chargePointId);
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new Error(`Charger ${chargePointId} is not connected`)
      );
    }

    const messageId = randomUUID();
    const frame: OcppFrame = [2, messageId, action, payload];

    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pendingCalls.delete(messageId);
        reject(
          new Error(
            `OCPP CALL timeout after ${timeoutMs}ms for ${chargePointId} (${action})`
          )
        );
      }, timeoutMs);

      conn.pendingCalls.set(messageId, {
        resolve,
        reject,
        timer,
        action,
      });

      try {
        this.sendFrame(conn, frame, action);
      } catch (err) {
        clearTimeout(timer);
        conn.pendingCalls.delete(messageId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  getPendingAction(chargePointId: string, messageId: string): string | undefined {
    return this.connections.get(chargePointId)?.pendingCalls.get(messageId)?.action;
  }

  resolveCall(
    chargePointId: string,
    messageId: string,
    payload: Record<string, unknown>
  ): boolean {
    const conn = this.connections.get(chargePointId);
    if (!conn) return false;
    const pending = conn.pendingCalls.get(messageId);
    if (!pending) return false;

    clearTimeout(pending.timer);
    conn.pendingCalls.delete(messageId);
    pending.resolve(payload);
    return true;
  }

  rejectCall(
    chargePointId: string,
    messageId: string,
    errorCode: string,
    errorDescription: string,
    errorDetails: Record<string, unknown> = {}
  ): boolean {
    const conn = this.connections.get(chargePointId);
    if (!conn) return false;
    const pending = conn.pendingCalls.get(messageId);
    if (!pending) return false;

    clearTimeout(pending.timer);
    conn.pendingCalls.delete(messageId);
    pending.reject(
      new OcppRpcError(
        errorCode as OcppRpcError['code'],
        `${errorCode}: ${errorDescription}`,
        errorDetails
      )
    );
    return true;
  }

  private clearPendingCalls(conn: ChargePointConnection, reason: Error): void {
    for (const [id, pending] of conn.pendingCalls.entries()) {
      clearTimeout(pending.timer);
      pending.reject(reason);
      conn.pendingCalls.delete(id);
    }
  }
}

export const connectionRegistry = new ConnectionRegistry();
