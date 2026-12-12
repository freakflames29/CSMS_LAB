import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  chargerRepo,
  cpoRepo,
  sessionRepo,
  stationRepo,
  tariffRepo,
  userRepo,
} from '../db/repositories.js';
import {
  connectionRegistry,
  sendRemoteStart,
  sendRemoteStop,
} from '../ocpp/gateway.js';
import type {
  ChargerWithDetails,
  ChargingSessionWithDetails,
  Connector,
  CpoTenant,
  EvUser,
  StationWithDetails,
  TariffWithCpo,
} from '../types.js';

export const ocpiRouter = Router();

const DEFAULT_COUNTRY_CODE = 'IN';

function ocpiOk<T>(res: Response, data: T, totalCount?: number): void {
  if (totalCount !== undefined) {
    res.setHeader('X-Total-Count', String(totalCount));
    res.setHeader('X-Limit', String(Math.max(totalCount, 100)));
  }
  res.json({
    data,
    status_code: 1000,
    status_message: 'Success',
    timestamp: new Date().toISOString(),
  });
}

function ocpiError(
  res: Response,
  httpStatus: number,
  ocpiStatusCode: number,
  message: string
): void {
  res.status(httpStatus).json({
    status_code: ocpiStatusCode,
    status_message: message,
    timestamp: new Date().toISOString(),
  });
}

function getBaseUrl(req: Request): string {
  const host = req.get('host') || 'localhost:8080';
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  return `${proto}://${host}`;
}

function mapConnectorStatusToOcpi(status: string, isOnline: number): string {
  if (!isOnline) return 'UNKNOWN';
  switch (status) {
    case 'Available':
      return 'AVAILABLE';
    case 'Preparing':
    case 'Charging':
    case 'SuspendedEV':
    case 'SuspendedEVSE':
    case 'Finishing':
    case 'Occupied':
      return 'CHARGING';
    case 'Reserved':
      return 'RESERVED';
    case 'Unavailable':
      return 'INOPERATIVE';
    case 'Faulted':
      return 'OUTOFORDER';
    default:
      return 'AVAILABLE';
  }
}

function mapConnectorStandardToOcpi(connectorType: string): string {
  switch (connectorType) {
    case 'CCS2':
      return 'IEC_62196_T2_COMBO';
    case 'CHAdeMO':
      return 'CHADEMO';
    case 'Type2':
      return 'IEC_62196_T2';
    case 'BharatDC001':
      return 'GBT_DC';
    default:
      return 'IEC_62196_T2';
  }
}

function mapConnectorToOcpi(connector: Connector, charger: ChargerWithDetails) {
  const isDc = charger.charger_type === 'DC_FAST';
  const maxPowerKw = connector.max_power_kw || charger.max_power_kw || 22;
  const maxPowerW = Math.round(maxPowerKw * 1000);
  const maxVoltage = isDc ? 500 : 400;
  const maxAmperage = Math.max(16, Math.round(maxPowerW / maxVoltage));

  return {
    id: String(connector.connector_number),
    standard: mapConnectorStandardToOcpi(connector.connector_type),
    format: 'CABLE',
    power_type: isDc ? 'DC' : 'AC_3_PHASE',
    max_voltage: maxVoltage,
    max_amperage: maxAmperage,
    max_electric_power: maxPowerW,
    tariff_ids: charger.tariff_id ? [String(charger.tariff_id)] : [],
    last_updated: connector.updated_at,
  };
}

function mapChargerToOcpiEvse(charger: ChargerWithDetails) {
  const connectors = charger.connectors.length > 0 ? charger.connectors : [];
  const primaryStatus = connectors[0]?.status ?? 'Available';
  return {
    uid: charger.charge_point_id,
    evse_id: `${DEFAULT_COUNTRY_CODE}*${charger.cpo_code || 'CPO'}*E${charger.id}`,
    status: mapConnectorStatusToOcpi(primaryStatus, charger.is_online),
    capabilities: ['REMOTE_START_STOP_CAPABLE', 'RFID_READER'],
    connectors: connectors.map((c) => mapConnectorToOcpi(c, charger)),
    physical_reference: charger.charge_point_id,
    last_updated: charger.last_heartbeat_at ?? charger.created_at,
  };
}

function mapStationToOcpiLocation(
  station: StationWithDetails,
  chargers: ChargerWithDetails[],
  cpo?: CpoTenant
) {
  const stationChargers = chargers.filter((c) => c.station_id === station.id);
  const partyCode = (cpo?.code || station.cpo_code || 'CPO').slice(0, 3).toUpperCase();

  return {
    country_code: DEFAULT_COUNTRY_CODE,
    party_id: partyCode,
    id: String(station.id),
    publish: true,
    name: station.name,
    address: station.address || 'Auto-registered via OCPP WebSocket',
    city: station.city || 'Kolkata',
    postal_code: '700001',
    country: 'IND',
    coordinates: {
      latitude: String(station.latitude ?? 0),
      longitude: String(station.longitude ?? 0),
    },
    evses: stationChargers.map(mapChargerToOcpiEvse),
    operator: {
      name: cpo?.name || station.cpo_name,
    },
    time_zone: 'Asia/Kolkata',
    last_updated: station.created_at,
  };
}

function mapTariffToOcpi(tariff: TariffWithCpo, cpo?: CpoTenant) {
  const partyCode = (cpo?.code || tariff.cpo_name || 'CPO').slice(0, 3).toUpperCase();
  const elements: Array<Record<string, unknown>> = [
    {
      price_components: [
        {
          type: 'ENERGY',
          price: tariff.base_rate_per_kwh,
          vat: tariff.gst_percent,
          step_size: 1,
        },
      ],
    },
  ];

  if (tariff.peak_rate_per_kwh !== tariff.base_rate_per_kwh) {
    elements.push({
      price_components: [
        {
          type: 'ENERGY',
          price: tariff.peak_rate_per_kwh,
          vat: tariff.gst_percent,
          step_size: 1,
        },
      ],
      restrictions: {
        start_time: `${String(tariff.peak_start_hour).padStart(2, '0')}:00`,
        end_time: `${String(tariff.peak_end_hour).padStart(2, '0')}:00`,
      },
    });
  }

  return {
    country_code: DEFAULT_COUNTRY_CODE,
    party_id: partyCode,
    id: String(tariff.id),
    currency: tariff.currency || 'INR',
    type: 'REGULAR',
    tariff_alt_text: [{ language: 'en', text: tariff.name }],
    elements,
    last_updated: tariff.created_at,
  };
}

function mapSessionToOcpi(
  s: ChargingSessionWithDetails,
  chargersById: Map<number, ChargerWithDetails>
) {
  const charger = chargersById.get(s.charger_id);
  const partyCode = (charger?.cpo_code || s.cpo_name || 'CPO').slice(0, 3).toUpperCase();
  return {
    country_code: DEFAULT_COUNTRY_CODE,
    party_id: partyCode,
    id: String(s.id),
    start_date_time: s.started_at,
    end_date_time: s.ended_at ?? undefined,
    kwh: s.energy_kwh,
    cdr_token: {
      country_code: DEFAULT_COUNTRY_CODE,
      party_id: partyCode,
      uid: s.id_tag,
      type: 'RFID',
      contract_id: s.id_tag,
    },
    auth_method: 'AUTH_REQUEST',
    authorization_reference: s.external_tx_id,
    location_id: String(charger?.station_id ?? 1),
    evse_uid: s.charge_point_id,
    connector_id: String(s.connector_number ?? 1),
    currency: 'INR',
    total_cost: {
      excl_vat: s.energy_cost,
      incl_vat: s.total_cost,
    },
    status: s.status === 'ACTIVE' ? 'ACTIVE' : s.status === 'COMPLETED' ? 'COMPLETED' : 'INVALID',
    last_updated: s.ended_at ?? s.started_at,
  };
}

function mapSessionToOcpiCdr(
  s: ChargingSessionWithDetails,
  chargersById: Map<number, ChargerWithDetails>,
  stationsById: Map<number, StationWithDetails>
) {
  const charger = chargersById.get(s.charger_id);
  const station = charger ? stationsById.get(charger.station_id) : undefined;
  const partyCode = (charger?.cpo_code || s.cpo_name || 'CPO').slice(0, 3).toUpperCase();
  const startMs = new Date(s.started_at).getTime();
  const endMs = s.ended_at ? new Date(s.ended_at).getTime() : Date.now();
  const totalTimeHours = Math.max(0, (endMs - startMs) / 3_600_000);

  return {
    country_code: DEFAULT_COUNTRY_CODE,
    party_id: partyCode,
    id: s.invoice_number ?? `CDR-${s.id}`,
    start_date_time: s.started_at,
    end_date_time: s.ended_at ?? new Date().toISOString(),
    session_id: String(s.id),
    cdr_token: {
      country_code: DEFAULT_COUNTRY_CODE,
      party_id: partyCode,
      uid: s.id_tag,
      type: 'RFID',
      contract_id: s.id_tag,
    },
    auth_method: 'AUTH_REQUEST',
    cdr_location: {
      id: String(station?.id ?? charger?.station_id ?? 1),
      name: station?.name ?? s.station_name,
      address: station?.address ?? 'Auto-registered via OCPP WebSocket',
      city: station?.city || 'Kolkata',
      postal_code: '700001',
      country: 'IND',
      coordinates: {
        latitude: String(station?.latitude ?? 0),
        longitude: String(station?.longitude ?? 0),
      },
      evse_uid: s.charge_point_id,
      evse_id: `${DEFAULT_COUNTRY_CODE}*${partyCode}*E${s.charger_id}`,
      connector_id: String(s.connector_number ?? 1),
      connector_standard: 'IEC_62196_T2_COMBO',
      connector_format: 'CABLE',
      connector_power_type: charger?.charger_type === 'DC_FAST' ? 'DC' : 'AC_3_PHASE',
    },
    currency: 'INR',
    charging_periods: [
      {
        start_date_time: s.started_at,
        dimensions: [
          {
            type: 'ENERGY',
            volume: s.energy_kwh,
          },
          {
            type: 'TIME',
            volume: Math.round(totalTimeHours * 10000) / 10000,
          },
        ],
        tariff_id: s.tariff_id ? String(s.tariff_id) : undefined,
      },
    ],
    total_cost: {
      excl_vat: s.energy_cost,
      incl_vat: s.total_cost,
    },
    total_energy: s.energy_kwh,
    total_time: Math.round(totalTimeHours * 10000) / 10000,
    last_updated: s.ended_at ?? s.started_at,
  };
}

function mapUserToOcpiToken(user: EvUser) {
  return {
    country_code: DEFAULT_COUNTRY_CODE,
    party_id: 'EMP',
    uid: user.id_tag,
    type: 'RFID',
    contract_id: user.id_tag,
    visual_number: user.id_tag,
    issuer: user.name,
    valid: user.is_blocked === 0,
    whitelist: user.is_blocked === 0 ? 'ALWAYS' : 'NEVER',
    last_updated: user.created_at,
  };
}

// ============================================================
// OCPI 2.2.1 Discovery Endpoints
// ============================================================

ocpiRouter.get('/versions', (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  ocpiOk(res, [
    {
      version: '2.2.1',
      url: `${baseUrl}/ocpi/2.2.1`,
    },
  ]);
});

ocpiRouter.get('/2.2.1', (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  ocpiOk(res, {
    version: '2.2.1',
    endpoints: [
      { identifier: 'locations', role: 'SENDER', url: `${baseUrl}/ocpi/2.2.1/locations` },
      { identifier: 'tariffs', role: 'SENDER', url: `${baseUrl}/ocpi/2.2.1/tariffs` },
      { identifier: 'sessions', role: 'SENDER', url: `${baseUrl}/ocpi/2.2.1/sessions` },
      { identifier: 'cdrs', role: 'SENDER', url: `${baseUrl}/ocpi/2.2.1/cdrs` },
      { identifier: 'tokens', role: 'RECEIVER', url: `${baseUrl}/ocpi/2.2.1/tokens` },
      { identifier: 'commands', role: 'RECEIVER', url: `${baseUrl}/ocpi/2.2.1/commands` },
    ],
  });
});

// ============================================================
// OCPI 2.2.1 Locations (CPO Sender)
// ============================================================

ocpiRouter.get('/2.2.1/locations', (_req: Request, res: Response) => {
  const stations = stationRepo.listAll();
  const chargers = chargerRepo.listAll();
  const cposById = new Map(cpoRepo.listAll().map((c) => [c.id, c]));
  const locations = stations.map((s) =>
    mapStationToOcpiLocation(s, chargers, cposById.get(s.cpo_id))
  );
  ocpiOk(res, locations, locations.length);
});

ocpiRouter.get('/2.2.1/locations/:locationId', (req: Request, res: Response) => {
  const id = Number(req.params.locationId);
  const station = Number.isInteger(id) ? stationRepo.getById(id) : undefined;
  if (!station) {
    ocpiError(res, 404, 2003, 'Unknown location');
    return;
  }
  const chargers = chargerRepo.listAll();
  const cpo = cpoRepo.getById(station.cpo_id);
  ocpiOk(res, mapStationToOcpiLocation(station, chargers, cpo));
});

ocpiRouter.get('/2.2.1/locations/:locationId/:evseUid', (req: Request, res: Response) => {
  const id = Number(req.params.locationId);
  const station = Number.isInteger(id) ? stationRepo.getById(id) : undefined;
  if (!station) {
    ocpiError(res, 404, 2003, 'Unknown location');
    return;
  }
  const charger = chargerRepo.getByChargePointId(req.params.evseUid);
  if (!charger || charger.station_id !== station.id) {
    ocpiError(res, 404, 2003, 'Unknown EVSE');
    return;
  }
  ocpiOk(res, mapChargerToOcpiEvse(charger));
});

// ============================================================
// OCPI 2.2.1 Tariffs (CPO Sender)
// ============================================================

ocpiRouter.get('/2.2.1/tariffs', (_req: Request, res: Response) => {
  const cposById = new Map(cpoRepo.listAll().map((c) => [c.id, c]));
  const tariffs = tariffRepo.listAll().map((t) => mapTariffToOcpi(t, cposById.get(t.cpo_id)));
  ocpiOk(res, tariffs, tariffs.length);
});

// ============================================================
// OCPI 2.2.1 Sessions & CDRs (CPO Sender)
// ============================================================

ocpiRouter.get('/2.2.1/sessions', (_req: Request, res: Response) => {
  const chargersById = new Map(chargerRepo.listAll().map((c) => [c.id, c]));
  const sessions = sessionRepo.listAll({ limit: 500 }).map((s) => mapSessionToOcpi(s, chargersById));
  ocpiOk(res, sessions, sessions.length);
});

ocpiRouter.get('/2.2.1/cdrs', (_req: Request, res: Response) => {
  const chargersById = new Map(chargerRepo.listAll().map((c) => [c.id, c]));
  const stationsById = new Map(stationRepo.listAll().map((s) => [s.id, s]));
  const cdrs = sessionRepo
    .listAll({ status: 'COMPLETED', limit: 500 })
    .map((s) => mapSessionToOcpiCdr(s, chargersById, stationsById));
  ocpiOk(res, cdrs, cdrs.length);
});

// ============================================================
// OCPI 2.2.1 Tokens (CPO Receiver)
// ============================================================

ocpiRouter.get('/2.2.1/tokens', (_req: Request, res: Response) => {
  const tokens = userRepo.listAll().map(mapUserToOcpiToken);
  ocpiOk(res, tokens, tokens.length);
});

const putTokenSchema = z.object({
  uid: z.string().trim().min(1).optional(),
  valid: z.boolean().optional(),
  issuer: z.string().trim().min(1).optional(),
});

ocpiRouter.put(
  '/2.2.1/tokens/:countryCode/:partyId/:tokenUid',
  (req: Request, res: Response) => {
    const parsed = putTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      ocpiError(res, 400, 2001, 'Invalid token payload');
      return;
    }

    const tokenUid = req.params.tokenUid;
    const existing = userRepo.getByIdTag(tokenUid);
    const isValid = parsed.data.valid ?? true;

    if (existing) {
      const updated = userRepo.setBlockedStatus(existing.id, !isValid);
      ocpiOk(res, mapUserToOcpiToken(updated ?? existing));
      return;
    }

    const created = userRepo.create({
      id_tag: tokenUid,
      name: parsed.data.issuer ?? `OCPI User ${tokenUid}`,
      email: '',
      phone: '',
      wallet_balance: 1000,
      is_blocked: isValid ? 0 : 1,
    });
    ocpiOk(res, mapUserToOcpiToken(created));
  }
);

ocpiRouter.post('/2.2.1/tokens/:tokenUid/authorize', (req: Request, res: Response) => {
  const user = userRepo.getByIdTag(req.params.tokenUid);
  const allowed = user && user.is_blocked === 1 ? 'BLOCKED' : 'ALLOWED';
  ocpiOk(res, {
    allowed,
    token: user
      ? mapUserToOcpiToken(user)
      : {
          country_code: DEFAULT_COUNTRY_CODE,
          party_id: 'EMP',
          uid: req.params.tokenUid,
          type: 'RFID',
          contract_id: req.params.tokenUid,
          valid: true,
          whitelist: 'ALLOWED',
          last_updated: new Date().toISOString(),
        },
  });
});

// ============================================================
// OCPI 2.2.1 Commands (CPO Receiver -> OCPP Dispatch)
// ============================================================

const ocpiStartSessionSchema = z.object({
  response_url: z.string().url().optional(),
  token: z.object({
    uid: z.string().trim().min(1),
    type: z.string().optional(),
    contract_id: z.string().optional(),
  }),
  location_id: z.string().trim().min(1),
  evse_uid: z.string().trim().min(1).optional(),
  connector_id: z.string().trim().min(1).optional(),
  authorization_reference: z.string().optional(),
});

ocpiRouter.post('/2.2.1/commands/START_SESSION', async (req: Request, res: Response) => {
  const parsed = ocpiStartSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    ocpiError(res, 400, 2001, 'Invalid START_SESSION payload');
    return;
  }

  const { evse_uid, location_id, connector_id, token } = parsed.data;
  const user = userRepo.getByIdTag(token.uid);
  if (user && user.is_blocked === 1) {
    ocpiOk(res, { result: 'REJECTED', timeout: 15 });
    return;
  }

  let charger = evse_uid ? chargerRepo.getByChargePointId(evse_uid) : undefined;
  if (!charger) {
    const locIdNum = Number(location_id);
    if (Number.isInteger(locIdNum)) {
      charger = chargerRepo
        .listAll()
        .find((c) => c.station_id === locIdNum && c.is_online === 1);
    }
  }

  if (!charger || !connectionRegistry.get(charger.charge_point_id)) {
    ocpiOk(res, { result: 'UNKNOWN_LOCATION', timeout: 15 });
    return;
  }

  try {
    await sendRemoteStart(charger.charge_point_id, {
      connectorNumber: connector_id ? Number(connector_id) || 1 : 1,
      evseId: 1,
      idTag: token.uid,
    });
    ocpiOk(res, { result: 'ACCEPTED', timeout: 15 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Remote start failed';
    ocpiOk(res, {
      result: 'REJECTED',
      timeout: 15,
      message: [{ language: 'en', text: msg }],
    });
  }
});

const ocpiStopSessionSchema = z.object({
  response_url: z.string().url().optional(),
  session_id: z.string().trim().min(1),
});

ocpiRouter.post('/2.2.1/commands/STOP_SESSION', async (req: Request, res: Response) => {
  const parsed = ocpiStopSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    ocpiError(res, 400, 2001, 'Invalid STOP_SESSION payload');
    return;
  }

  const rawId = parsed.data.session_id;
  const numericId = Number(rawId);
  const session =
    (Number.isInteger(numericId) ? sessionRepo.getRawById(numericId) : undefined) ??
    sessionRepo.getByExternalTxId(rawId);

  if (!session || session.status !== 'ACTIVE') {
    ocpiOk(res, { result: 'UNKNOWN_SESSION', timeout: 15 });
    return;
  }

  const charger = chargerRepo.getById(session.charger_id);
  if (!charger || !connectionRegistry.get(charger.charge_point_id)) {
    ocpiOk(res, { result: 'REJECTED', timeout: 15 });
    return;
  }

  try {
    await sendRemoteStop(charger.charge_point_id, {
      sessionId: session.id,
      externalTxId: session.external_tx_id,
    });
    ocpiOk(res, { result: 'ACCEPTED', timeout: 15 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Remote stop failed';
    ocpiOk(res, {
      result: 'REJECTED',
      timeout: 15,
      message: [{ language: 'en', text: msg }],
    });
  }
});
