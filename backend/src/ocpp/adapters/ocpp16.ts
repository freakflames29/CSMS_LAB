import {
  chargerRepo,
  connectorRepo,
  sessionRepo,
  userRepo,
} from '../../db/repositories.js';
import {
  finalizeSessionTransaction,
  processMeterUpdate,
} from '../../services/billingService.js';
import type { OcppVersion } from '../../types.js';
import { connectionRegistry } from '../registry.js';
import type {
  AdapterContext,
  OcppAdapter,
  RemoteStartParams,
  RemoteStopParams,
} from '../types.js';
import { OcppRpcError } from '../types.js';
import {
  clearAutoStopGuard,
  emitChargerStatus,
  emitConnectorStatus,
  emitSessionEvent,
  ensureChargerExists,
  ensureConnectorExists,
  extractMeterReadings,
  registerAdapter,
  resolveChargerTariff,
  triggerSafetyAutoStopIfLowWallet,
  type GenericSampledValue,
} from './base.js';

interface Ocpp16MeterValue {
  timestamp?: string;
  sampledValue?: GenericSampledValue[];
}

function generateNumericTransactionId(): number {
  for (let i = 0; i < 10; i++) {
    const candidate = Math.floor(100_000 + Math.random() * 899_999);
    if (!sessionRepo.getByExternalTxId(String(candidate))) {
      return candidate;
    }
  }
  return Math.floor(Date.now() % 2_000_000_000);
}

export class Ocpp16Adapter implements OcppAdapter {
  public readonly version: OcppVersion = '1.6';

  async handleCall(
    ctx: AdapterContext,
    action: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    switch (action) {
      case 'BootNotification':
        return this.handleBootNotification(ctx, payload);
      case 'Heartbeat':
        return this.handleHeartbeat(ctx);
      case 'StatusNotification':
        return this.handleStatusNotification(ctx, payload);
      case 'Authorize':
        return this.handleAuthorize(payload);
      case 'StartTransaction':
        return this.handleStartTransaction(ctx, payload);
      case 'MeterValues':
        return this.handleMeterValues(ctx, payload);
      case 'StopTransaction':
        return this.handleStopTransaction(ctx, payload);
      case 'DataTransfer':
        return { status: 'Accepted' };
      default:
        throw new OcppRpcError(
          'NotImplemented',
          `Action ${action} is not implemented for OCPP 1.6`
        );
    }
  }

  private handleBootNotification(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const charger = chargerRepo.autoRegisterCharger({
      charge_point_id: ctx.chargePointId,
      ocpp_version: '1.6',
      vendor:
        typeof payload.chargePointVendor === 'string'
          ? payload.chargePointVendor
          : undefined,
      model:
        typeof payload.chargePointModel === 'string'
          ? payload.chargePointModel
          : undefined,
      serial_number:
        typeof payload.chargePointSerialNumber === 'string'
          ? payload.chargePointSerialNumber
          : undefined,
      firmware_version:
        typeof payload.firmwareVersion === 'string'
          ? payload.firmwareVersion
          : undefined,
    });

    emitChargerStatus(charger);

    return {
      status: 'Accepted',
      currentTime: new Date().toISOString(),
      interval: 60,
    };
  }

  private handleHeartbeat(ctx: AdapterContext): Record<string, unknown> {
    ensureChargerExists(ctx.chargePointId, '1.6');
    const updated = chargerRepo.updateHeartbeat(ctx.chargePointId);
    if (updated) {
      emitChargerStatus(updated);
    }
    return {
      currentTime: new Date().toISOString(),
    };
  }

  private handleStatusNotification(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const charger = ensureChargerExists(ctx.chargePointId, '1.6');
    const connectorId = Number(payload.connectorId ?? 0);
    const status =
      typeof payload.status === 'string' ? payload.status : 'Available';
    const errorCode =
      typeof payload.errorCode === 'string' ? payload.errorCode : 'NoError';

    if (connectorId > 0) {
      const connector = connectorRepo.upsertStatus({
        charger_id: charger.id,
        evse_id: 1,
        connector_number: connectorId,
        connector_type: charger.charger_type === 'DC_FAST' ? 'CCS2' : 'Type2',
        max_power_kw: charger.max_power_kw,
        status,
        error_code: errorCode,
      });
      emitConnectorStatus(charger, connector);
    } else {
      const updatedConnectors = connectorRepo.markAllStatusForCharger(
        charger.id,
        status,
        errorCode
      );
      for (const conn of updatedConnectors) {
        emitConnectorStatus(charger, conn);
      }
    }

    return {};
  }

  private handleAuthorize(payload: Record<string, unknown>): Record<string, unknown> {
    const idTag = typeof payload.idTag === 'string' ? payload.idTag.trim() : '';
    if (!idTag) {
      return {
        idTagInfo: { status: 'Invalid' },
      };
    }

    const user = userRepo.getByIdTag(idTag);
    const status: 'Accepted' | 'Blocked' =
      user && user.is_blocked === 1 ? 'Blocked' : 'Accepted';

    return {
      idTagInfo: { status },
    };
  }

  private handleStartTransaction(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const charger = ensureChargerExists(ctx.chargePointId, '1.6');
    const connectorId = Math.max(1, Number(payload.connectorId ?? 1));
    const idTag = typeof payload.idTag === 'string' ? payload.idTag : 'GUEST';
    const meterStartWh = Number(payload.meterStart ?? 0);
    const startedAt =
      typeof payload.timestamp === 'string'
        ? payload.timestamp
        : new Date().toISOString();

    const user = userRepo.getByIdTag(idTag);
    if (user && user.is_blocked === 1) {
      return {
        transactionId: 0,
        idTagInfo: { status: 'Blocked' },
      };
    }

    ensureConnectorExists(charger, connectorId, 1, 'Charging');
    const connector = connectorRepo.upsertStatus({
      charger_id: charger.id,
      evse_id: 1,
      connector_number: connectorId,
      status: 'Charging',
      error_code: 'NoError',
    });
    emitConnectorStatus(charger, connector);

    const txId = generateNumericTransactionId();
    const { tariff, ratePerKwh, isPeak } = resolveChargerTariff(charger);

    const session = sessionRepo.create({
      external_tx_id: String(txId),
      charger_id: charger.id,
      connector_id: connector.id,
      cpo_id: charger.cpo_id,
      ev_user_id: user?.id ?? null,
      id_tag: idTag,
      tariff_id: tariff?.id ?? null,
      meter_start_kwh: Number.isFinite(meterStartWh) ? meterStartWh / 1000 : 0,
      applied_rate_per_kwh: ratePerKwh,
      is_peak_applied: isPeak ? 1 : 0,
      started_at: startedAt,
    });

    emitSessionEvent('session_started', session);

    return {
      transactionId: txId,
      idTagInfo: { status: 'Accepted' },
    };
  }

  private handleMeterValues(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const charger = ensureChargerExists(ctx.chargePointId, '1.6');
    const connectorId = Number(payload.connectorId ?? 1);
    const txId =
      payload.transactionId !== undefined ? String(payload.transactionId) : undefined;

    const connector =
      connectorId > 0
        ? connectorRepo.getByChargerAndNumbers(charger.id, connectorId, 1)
        : undefined;

    const session =
      (txId ? sessionRepo.getByExternalTxId(txId) : undefined) ??
      sessionRepo.getActiveByChargerAndConnector(charger.id, connector?.id);

    if (!session || session.status !== 'ACTIVE') {
      return {};
    }

    const meterValues = Array.isArray(payload.meterValue)
      ? (payload.meterValue as Ocpp16MeterValue[])
      : [];

    let latestSession = session;
    for (const mv of meterValues) {
      const readings = extractMeterReadings(mv.sampledValue);
      const ts = mv.timestamp ? new Date(mv.timestamp) : new Date();
      const currentMeterKwh =
        readings.energyKwh !== undefined
          ? readings.energyKwh
          : latestSession.last_meter_kwh;

      const updated = processMeterUpdate({
        sessionId: latestSession.id,
        currentMeterKwh,
        powerKw: readings.powerKw,
        socPercent: readings.socPercent,
        voltageV: readings.voltageV,
        currentA: readings.currentA,
        timestamp: Number.isNaN(ts.getTime()) ? new Date() : ts,
      });

      if (updated) {
        latestSession = updated;
      }
    }

    if (meterValues.length > 0) {
      emitSessionEvent('session_updated', latestSession);
      triggerSafetyAutoStopIfLowWallet(
        ctx.chargePointId,
        latestSession.id,
        latestSession.external_tx_id
      );
    }

    return {};
  }

  private handleStopTransaction(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const charger = ensureChargerExists(ctx.chargePointId, '1.6');
    const txId =
      payload.transactionId !== undefined ? String(payload.transactionId) : undefined;
    const meterStopWh =
      payload.meterStop !== undefined ? Number(payload.meterStop) : undefined;
    const reason = typeof payload.reason === 'string' ? payload.reason : 'Local';
    const endedAt =
      typeof payload.timestamp === 'string' ? new Date(payload.timestamp) : new Date();

    const session =
      (txId ? sessionRepo.getByExternalTxId(txId) : undefined) ??
      sessionRepo.getActiveByChargerAndConnector(charger.id);

    if (session) {
      const finalized = finalizeSessionTransaction({
        sessionId: session.id,
        finalMeterKwh:
          meterStopWh !== undefined && Number.isFinite(meterStopWh)
            ? meterStopWh / 1000
            : undefined,
        stopReason: reason,
        endedAt: Number.isNaN(endedAt.getTime()) ? new Date() : endedAt,
      });

      clearAutoStopGuard(session.id);

      if (finalized) {
        const connector = connectorRepo.upsertStatus({
          charger_id: charger.id,
          evse_id: finalized.sessionDetails.evse_id,
          connector_number: finalized.sessionDetails.connector_number,
          status: 'Available',
          error_code: 'NoError',
        });
        emitConnectorStatus(charger, connector);

        if (!finalized.alreadyFinalized) {
          emitSessionEvent('session_ended', finalized.sessionDetails);
        }
      }
    }

    return {
      idTagInfo: { status: 'Accepted' },
    };
  }

  async sendRemoteStart(
    chargePointId: string,
    params: RemoteStartParams
  ): Promise<Record<string, unknown>> {
    return connectionRegistry.sendCall(chargePointId, 'RemoteStartTransaction', {
      connectorId: params.connectorNumber ?? 1,
      idTag: params.idTag,
    });
  }

  async sendRemoteStop(
    chargePointId: string,
    params: RemoteStopParams
  ): Promise<Record<string, unknown>> {
    const numericTxId = Number(params.externalTxId);
    return connectionRegistry.sendCall(chargePointId, 'RemoteStopTransaction', {
      transactionId: Number.isFinite(numericTxId)
        ? numericTxId
        : params.externalTxId,
    });
  }
}

export const ocpp16Adapter = new Ocpp16Adapter();
registerAdapter(ocpp16Adapter);
