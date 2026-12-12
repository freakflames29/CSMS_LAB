import {
  chargerRepo,
  connectorRepo,
  sessionRepo,
  tariffRepo,
} from '../../db/repositories.js';
import { eventBus } from '../../events/eventBus.js';
import {
  checkLowWalletBalance,
  getApplicableRate,
} from '../../services/billingService.js';
import type {
  ChargerWithDetails,
  ChargingSessionWithDetails,
  Connector,
  OcppVersion,
  Tariff,
} from '../../types.js';
import { connectionRegistry } from '../registry.js';
import type {
  CostUpdatedParams,
  NormalizedMeterReadings,
  OcppAdapter,
  RemoteStartParams,
  RemoteStopParams,
} from '../types.js';

export interface GenericSampledValue {
  value: string | number;
  measurand?: string;
  unit?: string;
  unitOfMeasure?: {
    unit?: string;
    multiplier?: number;
  };
}

/**
 * Normalizes OCPP Energy.Active.Import.Register values to kWh.
 * Per OCPP 1.6 / 2.0.1 / 2.1 specs, default unit when omitted is Wh.
 */
export function normalizeEnergyToKwh(
  rawValue: number,
  unit?: string,
  multiplier?: number
): number {
  if (!Number.isFinite(rawValue)) return 0;
  const scaled = multiplier !== undefined ? rawValue * 10 ** multiplier : rawValue;
  const normalizedUnit = (unit ?? 'Wh').trim().toLowerCase();
  if (normalizedUnit === 'kwh') {
    return scaled;
  }
  if (normalizedUnit === 'mwh') {
    return scaled * 1000;
  }
  return scaled / 1000;
}

/**
 * Normalizes OCPP Power.Active.Import values to kW.
 * Per OCPP specs, default unit when omitted is W.
 */
export function normalizePowerToKw(
  rawValue: number,
  unit?: string,
  multiplier?: number
): number {
  if (!Number.isFinite(rawValue)) return 0;
  const scaled = multiplier !== undefined ? rawValue * 10 ** multiplier : rawValue;
  const normalizedUnit = (unit ?? 'W').trim().toLowerCase();
  if (normalizedUnit === 'kw') {
    return scaled;
  }
  if (normalizedUnit === 'mw') {
    return scaled * 1000;
  }
  return scaled / 1000;
}

export function normalizeSoc(rawValue: number): number {
  if (!Number.isFinite(rawValue)) return 0;
  return Math.min(100, Math.max(0, Math.round(rawValue * 100) / 100));
}

export function extractMeterReadings(
  sampledValues: GenericSampledValue[] | undefined
): NormalizedMeterReadings {
  const result: NormalizedMeterReadings = {};
  if (!Array.isArray(sampledValues)) return result;

  for (const sv of sampledValues) {
    const numericVal = Number(sv.value);
    if (!Number.isFinite(numericVal)) continue;

    const measurand = sv.measurand ?? 'Energy.Active.Import.Register';
    const unit = sv.unitOfMeasure?.unit ?? sv.unit;
    const multiplier = sv.unitOfMeasure?.multiplier;

    if (measurand === 'Energy.Active.Import.Register') {
      result.energyKwh = normalizeEnergyToKwh(numericVal, unit, multiplier);
    } else if (measurand === 'Power.Active.Import') {
      result.powerKw = normalizePowerToKw(numericVal, unit, multiplier);
    } else if (measurand === 'SoC') {
      result.socPercent = normalizeSoc(numericVal);
    } else if (measurand === 'Voltage') {
      result.voltageV = Math.round(numericVal * 100) / 100;
    } else if (measurand === 'Current.Import') {
      result.currentA = Math.round(numericVal * 100) / 100;
    }
  }

  return result;
}

export function emitChargerStatus(charger: ChargerWithDetails): void {
  eventBus.emitEvent('charger_status', {
    charge_point_id: charger.charge_point_id,
    charger_id: charger.id,
    cpo_id: charger.cpo_id,
    station_id: charger.station_id,
    ocpp_version: charger.ocpp_version,
    is_online: charger.is_online === 1,
    last_heartbeat_at: charger.last_heartbeat_at,
    boot_status: charger.boot_status,
  });
}

export function emitConnectorStatus(
  charger: Pick<ChargerWithDetails, 'charge_point_id' | 'cpo_id'>,
  connector: Connector
): void {
  eventBus.emitEvent('connector_status', {
    connector_id: connector.id,
    charger_id: connector.charger_id,
    charge_point_id: charger.charge_point_id,
    cpo_id: charger.cpo_id,
    evse_id: connector.evse_id,
    connector_number: connector.connector_number,
    status: connector.status,
    error_code: connector.error_code,
    updated_at: connector.updated_at,
  });
}

export function emitSessionEvent(
  eventName: 'session_started' | 'session_updated' | 'session_ended',
  session: ChargingSessionWithDetails
): void {
  eventBus.emitEvent(eventName, { session });
}

export function resolveChargerTariff(charger: ChargerWithDetails): {
  tariff: Tariff | undefined;
  ratePerKwh: number;
  isPeak: boolean;
} {
  const tariff =
    (charger.tariff_id !== null ? tariffRepo.getById(charger.tariff_id) : undefined) ??
    tariffRepo.getDefaultForCpo(charger.cpo_id);

  if (!tariff) {
    return { tariff: undefined, ratePerKwh: 12, isPeak: false };
  }

  const { ratePerKwh, isPeak } = getApplicableRate(tariff, new Date());
  return { tariff, ratePerKwh, isPeak };
}

export function ensureChargerExists(
  chargePointId: string,
  protocolVersion: OcppVersion
): ChargerWithDetails {
  const existing = chargerRepo.getByChargePointId(chargePointId);
  if (existing) {
    return existing;
  }
  const registered = chargerRepo.autoRegisterCharger({
    charge_point_id: chargePointId,
    ocpp_version: protocolVersion,
  });
  emitChargerStatus(registered);
  return registered;
}

export function ensureConnectorExists(
  charger: ChargerWithDetails,
  connectorNumber: number,
  evseId: number = 1,
  initialStatus: string = 'Available'
): Connector {
  const existing = connectorRepo.getByChargerAndNumbers(
    charger.id,
    connectorNumber,
    evseId
  );
  if (existing) return existing;

  return connectorRepo.upsertStatus({
    charger_id: charger.id,
    evse_id: evseId,
    connector_number: connectorNumber,
    connector_type: charger.charger_type === 'DC_FAST' ? 'CCS2' : 'Type2',
    max_power_kw: charger.max_power_kw,
    status: initialStatus,
    error_code: 'NoError',
  });
}

const adapterRegistry = new Map<OcppVersion, OcppAdapter>();

export function registerAdapter(adapter: OcppAdapter): void {
  adapterRegistry.set(adapter.version, adapter);
}

export function getAdapter(version: OcppVersion): OcppAdapter {
  const adapter = adapterRegistry.get(version);
  if (!adapter) {
    throw new Error(`No OCPP adapter registered for version ${version}`);
  }
  return adapter;
}

export async function sendRemoteStart(
  chargePointId: string,
  params: RemoteStartParams
): Promise<Record<string, unknown>> {
  const conn = connectionRegistry.get(chargePointId);
  if (!conn) {
    throw new Error(`Charger ${chargePointId} is not connected`);
  }
  const adapter = getAdapter(conn.protocolVersion);
  return adapter.sendRemoteStart(chargePointId, params);
}

export async function sendRemoteStop(
  chargePointId: string,
  params: RemoteStopParams
): Promise<Record<string, unknown>> {
  const conn = connectionRegistry.get(chargePointId);
  if (!conn) {
    throw new Error(`Charger ${chargePointId} is not connected`);
  }

  let resolvedTxId = params.externalTxId;
  if (!resolvedTxId && params.sessionId !== undefined) {
    const session = sessionRepo.getRawById(params.sessionId);
    resolvedTxId = session?.external_tx_id;
  }
  if (!resolvedTxId) {
    const charger = chargerRepo.getByChargePointId(chargePointId);
    if (charger) {
      const active = sessionRepo.getActiveByChargerAndConnector(charger.id);
      resolvedTxId = active?.external_tx_id;
    }
  }

  if (!resolvedTxId) {
    throw new Error(`No active transaction found for charger ${chargePointId}`);
  }

  const adapter = getAdapter(conn.protocolVersion);
  return adapter.sendRemoteStop(chargePointId, {
    ...params,
    externalTxId: resolvedTxId,
  });
}

export async function sendCostUpdated(
  chargePointId: string,
  params: CostUpdatedParams
): Promise<Record<string, unknown> | undefined> {
  const conn = connectionRegistry.get(chargePointId);
  if (!conn) return undefined;
  const adapter = getAdapter(conn.protocolVersion);
  if (!adapter.sendCostUpdated) return undefined;
  return adapter.sendCostUpdated(chargePointId, params);
}

export async function sendSetDefaultTariff(
  chargePointId: string,
  tariff: Tariff
): Promise<Record<string, unknown>> {
  const conn = connectionRegistry.get(chargePointId);
  if (!conn) {
    throw new Error(`Charger ${chargePointId} is not connected`);
  }
  const adapter = getAdapter(conn.protocolVersion);
  if (!adapter.sendSetDefaultTariff) {
    throw new Error(
      `Charger ${chargePointId} is using OCPP ${conn.protocolVersion}; SetDefaultTariff requires OCPP 2.1`
    );
  }
  return adapter.sendSetDefaultTariff(chargePointId, tariff);
}

export async function sendTriggerMeterValues(
  chargePointId: string,
  connectorId?: number
): Promise<Record<string, unknown>> {
  const conn = connectionRegistry.get(chargePointId);
  if (!conn) {
    throw new Error(`Charger ${chargePointId} is not connected`);
  }
  if (conn.protocolVersion === '1.6') {
    return connectionRegistry.sendCall(chargePointId, 'TriggerMessage', {
      requestedMessage: 'MeterValues',
      ...(connectorId !== undefined ? { connectorId } : {}),
    });
  }
  return connectionRegistry.sendCall(chargePointId, 'TriggerMessage', {
    requestedMessage: 'MeterValues',
    ...(connectorId !== undefined ? { evse: { id: 1, connectorId } } : {}),
  });
}

export async function sendMeterSampleInterval(
  chargePointId: string,
  intervalSeconds: number
): Promise<Record<string, unknown>> {
  const conn = connectionRegistry.get(chargePointId);
  if (!conn) {
    throw new Error(`Charger ${chargePointId} is not connected`);
  }
  if (conn.protocolVersion === '1.6') {
    return connectionRegistry.sendCall(chargePointId, 'ChangeConfiguration', {
      key: 'MeterValueSampleInterval',
      value: String(Math.max(1, Math.round(intervalSeconds))),
    });
  }
  return connectionRegistry.sendCall(chargePointId, 'SetVariables', {
    setVariableData: [
      {
        attributeValue: String(Math.max(1, Math.round(intervalSeconds))),
        component: { name: 'SampledDataCtrlr' },
        variable: { name: 'TxUpdatedInterval' },
      },
    ],
  });
}

const autoStopInFlight = new Set<number>();

export function triggerSafetyAutoStopIfLowWallet(
  chargePointId: string,
  sessionId: number,
  externalTxId: string
): void {
  if (autoStopInFlight.has(sessionId)) {
    return;
  }

  const check = checkLowWalletBalance(sessionId);
  if (!check.isLow) {
    return;
  }

  autoStopInFlight.add(sessionId);
  console.warn(
    `[OCPP] Safety auto-stop triggered for ${chargePointId} session ${sessionId} (wallet ${check.walletBalance} < cost ${check.totalCost})`
  );

  void sendRemoteStop(chargePointId, {
    sessionId,
    externalTxId,
  })
    .catch((err) => {
      console.error(
        `[OCPP] Failed safety auto-stop on ${chargePointId} session ${sessionId}:`,
        err
      );
      autoStopInFlight.delete(sessionId);
    });
}

export function clearAutoStopGuard(sessionId: number): void {
  autoStopInFlight.delete(sessionId);
}
