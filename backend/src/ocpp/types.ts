import type { WebSocket } from 'ws';
import type { OcppVersion, Tariff } from '../types.js';

export type OcppCallFrame = [2, string, string, Record<string, unknown>];
export type OcppCallResultFrame = [3, string, Record<string, unknown>];
export type OcppCallErrorFrame = [4, string, string, string, Record<string, unknown>];
export type OcppCallResultErrorFrame = [5, string, string, string, Record<string, unknown>];
export type OcppSendFrame = [6, string, string, Record<string, unknown>];

export type OcppFrame =
  | OcppCallFrame
  | OcppCallResultFrame
  | OcppCallErrorFrame
  | OcppCallResultErrorFrame
  | OcppSendFrame;

export type OcppErrorCode =
  | 'NotImplemented'
  | 'NotSupported'
  | 'InternalError'
  | 'ProtocolError'
  | 'SecurityError'
  | 'FormationViolation'
  | 'FormatViolation'
  | 'PropertyConstraintViolation'
  | 'OccurrenceConstraintViolation'
  | 'TypeConstraintViolation'
  | 'GenericError';

export class OcppRpcError extends Error {
  public readonly code: OcppErrorCode;
  public readonly details: Record<string, unknown>;

  constructor(
    code: OcppErrorCode,
    message: string,
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'OcppRpcError';
    this.code = code;
    this.details = details;
  }
}

export interface PendingCall {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  action: string;
}

export interface ChargePointConnection {
  chargePointId: string;
  protocolVersion: OcppVersion;
  ws: WebSocket;
  connectedAt: Date;
  pendingCalls: Map<string, PendingCall>;
  isAlive: boolean;
}

export interface AdapterContext {
  chargePointId: string;
  protocolVersion: OcppVersion;
}

export interface RemoteStartParams {
  connectorNumber?: number;
  evseId?: number;
  idTag: string;
}

export interface RemoteStopParams {
  sessionId?: number;
  externalTxId?: string;
}

export interface CostUpdatedParams {
  transactionId: string;
  totalCost: number;
}

export interface NormalizedMeterReadings {
  energyKwh?: number;
  powerKw?: number;
  socPercent?: number;
  voltageV?: number;
  currentA?: number;
}

export interface OcppAdapter {
  readonly version: OcppVersion;
  handleCall(
    ctx: AdapterContext,
    action: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>>;
  handleSend?(
    ctx: AdapterContext,
    action: string,
    payload: Record<string, unknown>
  ): Promise<void>;
  sendRemoteStart(
    chargePointId: string,
    params: RemoteStartParams
  ): Promise<Record<string, unknown>>;
  sendRemoteStop(
    chargePointId: string,
    params: RemoteStopParams
  ): Promise<Record<string, unknown>>;
  sendCostUpdated?(
    chargePointId: string,
    params: CostUpdatedParams
  ): Promise<Record<string, unknown>>;
  sendSetDefaultTariff?(
    chargePointId: string,
    tariff: Tariff
  ): Promise<Record<string, unknown>>;
}
