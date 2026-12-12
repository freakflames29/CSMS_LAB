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
  CostUpdatedParams,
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

interface Ocpp201MeterValue {
  timestamp?: string;
  sampledValue?: GenericSampledValue[];
}

function mapChargingStateToConnectorStatus(chargingState?: string): string | undefined {
  switch (chargingState) {
    case 'Charging':
      return 'Charging';
    case 'EVConnected':
      return 'Preparing';
    case 'SuspendedEV':
      return 'SuspendedEV';
    case 'SuspendedEVSE':
      return 'SuspendedEVSE';
    case 'Idle':
      return 'Available';
    default:
      return undefined;
  }
}

export class Ocpp201Adapter implements OcppAdapter {
  public readonly version: OcppVersion = '2.0.1';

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
      case 'TransactionEvent':
        return this.handleTransactionEvent(ctx, payload);
      case 'NotifyReport':
      case 'NotifyEvent':
      case 'MeterValues':
        return {};
      default:
        throw new OcppRpcError(
          'NotImplemented',
          `Action ${action} is not implemented for OCPP ${this.version}`
        );
    }
  }

  protected handleBootNotification(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const chargingStation =
      typeof payload.chargingStation === 'object' && payload.chargingStation !== null
        ? (payload.chargingStation as Record<string, unknown>)
        : {};

    const charger = chargerRepo.autoRegisterCharger({
      charge_point_id: ctx.chargePointId,
      ocpp_version: this.version,
      vendor:
        typeof chargingStation.vendorName === 'string'
          ? chargingStation.vendorName
          : undefined,
      model:
        typeof chargingStation.model === 'string'
          ? chargingStation.model
          : undefined,
      serial_number:
        typeof chargingStation.serialNumber === 'string'
          ? chargingStation.serialNumber
          : undefined,
      firmware_version:
        typeof chargingStation.firmwareVersion === 'string'
          ? chargingStation.firmwareVersion
          : undefined,
    });

    emitChargerStatus(charger);

    return {
      currentTime: new Date().toISOString(),
      interval: 60,
      status: 'Accepted',
    };
  }

  protected handleHeartbeat(ctx: AdapterContext): Record<string, unknown> {
    ensureChargerExists(ctx.chargePointId, this.version);
    const updated = chargerRepo.updateHeartbeat(ctx.chargePointId);
    if (updated) {
      emitChargerStatus(updated);
    }
    return {
      currentTime: new Date().toISOString(),
    };
  }

  protected handleStatusNotification(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const charger = ensureChargerExists(ctx.chargePointId, this.version);
    const evseId = Math.max(1, Number(payload.evseId ?? 1));
    const connectorId = Math.max(1, Number(payload.connectorId ?? 1));
    const connectorStatus =
      typeof payload.connectorStatus === 'string'
        ? payload.connectorStatus
        : 'Available';

    const connector = connectorRepo.upsertStatus({
      charger_id: charger.id,
      evse_id: evseId,
      connector_number: connectorId,
      connector_type: charger.charger_type === 'DC_FAST' ? 'CCS2' : 'Type2',
      max_power_kw: charger.max_power_kw,
      status: connectorStatus,
      error_code: 'NoError',
    });

    emitConnectorStatus(charger, connector);
    return {};
  }

  protected handleAuthorize(payload: Record<string, unknown>): Record<string, unknown> {
    const idTokenObj =
      typeof payload.idToken === 'object' && payload.idToken !== null
        ? (payload.idToken as Record<string, unknown>)
        : {};
    const token =
      typeof idTokenObj.idToken === 'string' ? idTokenObj.idToken.trim() : '';
    if (!token) {
      return {
        idTokenInfo: { status: 'Invalid' },
      };
    }

    const user = userRepo.getByIdTag(token);
    const status: 'Accepted' | 'Blocked' =
      user && user.is_blocked === 1 ? 'Blocked' : 'Accepted';

    return {
      idTokenInfo: { status },
    };
  }

  protected handleTransactionEvent(
    ctx: AdapterContext,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    const charger = ensureChargerExists(ctx.chargePointId, this.version);
    const eventType =
      typeof payload.eventType === 'string' ? payload.eventType : '';
    const timestampStr =
      typeof payload.timestamp === 'string'
        ? payload.timestamp
        : new Date().toISOString();
    const triggerReason =
      typeof payload.triggerReason === 'string' ? payload.triggerReason : 'Authorized';

    const txInfo =
      typeof payload.transactionInfo === 'object' && payload.transactionInfo !== null
        ? (payload.transactionInfo as Record<string, unknown>)
        : {};
    const externalTxId =
      txInfo.transactionId !== undefined ? String(txInfo.transactionId) : '';

    const evse =
      typeof payload.evse === 'object' && payload.evse !== null
        ? (payload.evse as Record<string, unknown>)
        : {};
    const evseId = Math.max(1, Number(evse.id ?? 1));
    const connectorNumber = Math.max(1, Number(evse.connectorId ?? 1));

    const idTokenObj =
      typeof payload.idToken === 'object' && payload.idToken !== null
        ? (payload.idToken as Record<string, unknown>)
        : undefined;
    const idTag =
      idTokenObj && typeof idTokenObj.idToken === 'string'
        ? idTokenObj.idToken
        : 'GUEST';

    const meterValues = Array.isArray(payload.meterValue)
      ? (payload.meterValue as Ocpp201MeterValue[])
      : [];

    if (!externalTxId) {
      throw new OcppRpcError(
        'PropertyConstraintViolation',
        'transactionInfo.transactionId is required'
      );
    }

    if (eventType === 'Started') {
      const user = idTokenObj ? userRepo.getByIdTag(idTag) : undefined;
      if (user && user.is_blocked === 1) {
        return {
          idTokenInfo: { status: 'Blocked' },
        };
      }

      const existingSession = sessionRepo.getByExternalTxId(externalTxId);
      if (!existingSession) {
        ensureConnectorExists(charger, connectorNumber, evseId, 'Charging');
        const initialConnStatus =
          mapChargingStateToConnectorStatus(
            typeof txInfo.chargingState === 'string'
              ? txInfo.chargingState
              : undefined
          ) ?? 'Charging';

        const connector = connectorRepo.upsertStatus({
          charger_id: charger.id,
          evse_id: evseId,
          connector_number: connectorNumber,
          status: initialConnStatus,
          error_code: 'NoError',
        });
        emitConnectorStatus(charger, connector);

        let meterStartKwh = 0;
        if (meterValues.length > 0) {
          const initialReadings = extractMeterReadings(meterValues[0]?.sampledValue);
          if (initialReadings.energyKwh !== undefined) {
            meterStartKwh = initialReadings.energyKwh;
          }
        }

        const { tariff, ratePerKwh, isPeak } = resolveChargerTariff(charger);
        const session = sessionRepo.create({
          external_tx_id: externalTxId,
          charger_id: charger.id,
          connector_id: connector.id,
          cpo_id: charger.cpo_id,
          ev_user_id: user?.id ?? null,
          id_tag: idTag,
          tariff_id: tariff?.id ?? null,
          meter_start_kwh: meterStartKwh,
          applied_rate_per_kwh: ratePerKwh,
          is_peak_applied: isPeak ? 1 : 0,
          started_at: timestampStr,
        });

        emitSessionEvent('session_started', session);
      }

      return idTokenObj ? { idTokenInfo: { status: 'Accepted' } } : {};
    }

    if (eventType === 'Updated') {
      const session = sessionRepo.getByExternalTxId(externalTxId);
      if (!session || session.status !== 'ACTIVE') {
        return {};
      }

      if (typeof txInfo.chargingState === 'string') {
        const mappedStatus = mapChargingStateToConnectorStatus(txInfo.chargingState);
        if (mappedStatus) {
          const conn = connectorRepo.upsertStatus({
            charger_id: charger.id,
            evse_id: session.evse_id,
            connector_number: session.connector_number,
            status: mappedStatus,
            error_code: 'NoError',
          });
          emitConnectorStatus(charger, conn);
        }
      }

      let latestSession = session;
      for (const mv of meterValues) {
        const readings = extractMeterReadings(mv.sampledValue);
        const ts = mv.timestamp ? new Date(mv.timestamp) : new Date(timestampStr);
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

        void this.sendCostUpdated(ctx.chargePointId, {
          transactionId: externalTxId,
          totalCost: latestSession.total_cost,
        }).catch((err) => {
          console.debug(
            `[OCPP ${this.version}] CostUpdated push skipped/failed for ${ctx.chargePointId}:`,
            err instanceof Error ? err.message : err
          );
        });

        triggerSafetyAutoStopIfLowWallet(
          ctx.chargePointId,
          latestSession.id,
          latestSession.external_tx_id
        );
      }

      return {};
    }

    if (eventType === 'Ended') {
      const session = sessionRepo.getByExternalTxId(externalTxId);
      if (session) {
        let finalMeterKwh: number | undefined;
        for (const mv of meterValues) {
          const readings = extractMeterReadings(mv.sampledValue);
          if (readings.energyKwh !== undefined) {
            finalMeterKwh = readings.energyKwh;
          }
        }

        const endedAt = new Date(timestampStr);
        const stopReason =
          typeof txInfo.stoppedReason === 'string'
            ? txInfo.stoppedReason
            : triggerReason;

        const finalized = finalizeSessionTransaction({
          sessionId: session.id,
          finalMeterKwh,
          stopReason,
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

      return {};
    }

    return {};
  }

  async sendRemoteStart(
    chargePointId: string,
    params: RemoteStartParams
  ): Promise<Record<string, unknown>> {
    const remoteStartId = Math.floor(1 + Math.random() * 1_000_000);
    return connectionRegistry.sendCall(chargePointId, 'RequestStartTransaction', {
      idToken: {
        idToken: params.idTag,
        type: 'ISO14443',
      },
      remoteStartId,
      evseId: params.evseId ?? params.connectorNumber ?? 1,
    });
  }

  async sendRemoteStop(
    chargePointId: string,
    params: RemoteStopParams
  ): Promise<Record<string, unknown>> {
    return connectionRegistry.sendCall(chargePointId, 'RequestStopTransaction', {
      transactionId: String(params.externalTxId),
    });
  }

  async sendCostUpdated(
    chargePointId: string,
    params: CostUpdatedParams
  ): Promise<Record<string, unknown>> {
    return connectionRegistry.sendCall(chargePointId, 'CostUpdated', {
      totalCost: params.totalCost,
      transactionId: params.transactionId,
    });
  }
}

export const ocpp201Adapter = new Ocpp201Adapter();
registerAdapter(ocpp201Adapter);
