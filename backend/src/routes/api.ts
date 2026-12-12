import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  chargerRepo,
  cpoRepo,
  ocppLogRepo,
  sessionRepo,
  stationRepo,
  tariffRepo,
  userRepo,
} from '../db/repositories.js';
import { eventBus } from '../events/eventBus.js';
import {
  connectionRegistry,
  sendMeterSampleInterval,
  sendRemoteStart,
  sendRemoteStop,
  sendSetDefaultTariff,
  sendTriggerMeterValues,
} from '../ocpp/gateway.js';
import { OcppRpcError } from '../ocpp/types.js';
import { buildGstInvoice } from '../services/billingService.js';
import type { SseEventMap, SseEventName } from '../types.js';

export const apiRouter = Router();

// ============================================================
// Validation & Error Helpers
// ============================================================

function parsePositiveIntParam(raw: string | undefined, label: string): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    return null;
  }
  void label;
  return n;
}

function parseOptionalCpoId(req: Request, res: Response): number | undefined | null {
  const raw = req.query.cpoId;
  if (raw === undefined || raw === '') return undefined;
  const str = Array.isArray(raw) ? String(raw[0]) : String(raw);
  const n = Number(str);
  if (!Number.isInteger(n) || n <= 0) {
    res.status(400).json({ error: 'Invalid cpoId query parameter' });
    return null;
  }
  return n;
}

function parseBody<T>(schema: z.ZodType<T>, req: Request, res: Response): T | null {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.') || 'body'}: ${firstIssue.message}`
      : 'Invalid request payload';
    res.status(400).json({
      error: message,
      details: result.error.flatten(),
    });
    return null;
  }
  return result.data;
}

function handleSqliteError(err: unknown, res: Response, fallbackMsg: string): void {
  const message = err instanceof Error ? err.message : fallbackMsg;
  if (message.includes('UNIQUE constraint failed')) {
    res.status(409).json({ error: 'A record with this unique identifier already exists', details: message });
    return;
  }
  if (message.includes('FOREIGN KEY constraint failed')) {
    res.status(400).json({ error: 'Referenced parent record does not exist', details: message });
    return;
  }
  console.error('[API] Unexpected error:', err);
  res.status(500).json({ error: fallbackMsg });
}

function extractCpoIdFromEvent<K extends SseEventName>(
  event: K,
  payload: SseEventMap[K]
): number | undefined {
  if (event === 'charger_status' || event === 'connector_status') {
    return (payload as SseEventMap['charger_status' | 'connector_status']).cpo_id;
  }
  if (event === 'session_started' || event === 'session_updated' || event === 'session_ended') {
    return (payload as SseEventMap['session_started']).session.cpo_id;
  }
  return undefined;
}

// ============================================================
// Schemas
// ============================================================

const createTenantSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  code: z.string().trim().min(1, 'Code is required').max(32),
  gstin: z.string().trim().min(5, 'GSTIN is required').max(20),
  contact_email: z.string().trim().email('Invalid contact email').optional().or(z.literal('')),
  is_active: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
});

const createStationSchema = z.object({
  cpo_id: z.coerce.number().int().positive(),
  name: z.string().trim().min(1, 'Station name is required').max(120),
  address: z.string().trim().min(1, 'Address is required').max(300),
  city: z.string().trim().min(1).max(80).optional(),
  state: z.string().trim().min(1).max(80).optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

const createChargerSchema = z.object({
  charge_point_id: z.string().trim().min(1, 'charge_point_id is required').max(64),
  station_id: z.coerce.number().int().positive(),
  cpo_id: z.coerce.number().int().positive().optional(),
  tariff_id: z.coerce.number().int().positive().nullable().optional(),
  ocpp_version: z.enum(['1.6', '2.0.1', '2.1']).default('1.6'),
  charger_type: z.enum(['AC', 'DC_FAST']).default('AC'),
  max_power_kw: z.coerce.number().positive().max(1000).optional(),
  vendor: z.string().trim().max(80).optional(),
  model: z.string().trim().max(80).optional(),
  serial_number: z.string().trim().max(80).optional(),
  firmware_version: z.string().trim().max(80).optional(),
  connectors_count: z.coerce.number().int().min(1).max(8).optional(),
  connector_type: z.string().trim().min(1).max(32).optional(),
  connectors: z
    .array(
      z.object({
        evse_id: z.coerce.number().int().positive().optional(),
        connector_number: z.coerce.number().int().positive(),
        connector_type: z.string().trim().min(1).max(32).optional(),
        max_power_kw: z.coerce.number().positive().max(1000).optional(),
        status: z.string().trim().min(1).optional(),
      })
    )
    .optional(),
});

const assignChargerTariffSchema = z.object({
  tariff_id: z.coerce.number().int().positive().nullable(),
});

const remoteStartSchema = z.object({
  connectorNumber: z.coerce.number().int().positive().optional(),
  connectorId: z.coerce.number().int().positive().optional(),
  evseId: z.coerce.number().int().positive().optional(),
  idTag: z.string().trim().min(1, 'idTag is required').max(64),
});

const remoteStopSchema = z
  .object({
    sessionId: z.coerce.number().int().positive().optional(),
    externalTxId: z.string().trim().min(1).max(128).optional(),
  })
  .default({});

const createTariffSchema = z.object({
  cpo_id: z.coerce.number().int().positive(),
  name: z.string().trim().min(1, 'Tariff name is required').max(120),
  currency: z.string().trim().min(3).max(6).optional(),
  base_rate_per_kwh: z.coerce.number().min(0).max(1000),
  peak_rate_per_kwh: z.coerce.number().min(0).max(1000),
  peak_start_hour: z.coerce.number().int().min(0).max(23).default(18),
  peak_end_hour: z.coerce.number().int().min(0).max(23).default(22),
  gst_percent: z.coerce.number().min(0).max(100).default(18),
  is_default: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
});

const updateTariffSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  base_rate_per_kwh: z.coerce.number().min(0).max(1000).optional(),
  peak_rate_per_kwh: z.coerce.number().min(0).max(1000).optional(),
  peak_start_hour: z.coerce.number().int().min(0).max(23).optional(),
  peak_end_hour: z.coerce.number().int().min(0).max(23).optional(),
  gst_percent: z.coerce.number().min(0).max(100).optional(),
  is_default: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
});

const createUserSchema = z.object({
  id_tag: z.string().trim().min(1, 'id_tag is required').max(64),
  name: z.string().trim().min(1, 'name is required').max(120),
  email: z.string().trim().email('Invalid email').optional().or(z.literal('')),
  phone: z.string().trim().max(32).optional(),
  wallet_balance: z.coerce.number().min(0).max(10000000).optional(),
  is_blocked: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
});

const topupUserSchema = z.object({
  amount: z.coerce.number().positive('Top-up amount must be greater than 0').max(1000000),
});

const updateUserStatusSchema = z.object({
  is_blocked: z.union([z.boolean(), z.number().int().min(0).max(1)]),
});

// ============================================================
// 1. Health & Live SSE Stream
// ============================================================

apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    connectedChargers: connectionRegistry.listConnected().length,
  });
});

apiRouter.get('/events', (req, res) => {
  const cpoId = parseOptionalCpoId(req, res);
  if (cpoId === null) return;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  req.socket?.setNoDelay(true);
  res.socket?.setNoDelay(true);

  res.write(`: connected ${new Date().toISOString()}\n\n`);

  const heartbeatTimer = setInterval(() => {
    if (!res.writableEnded) {
      res.write(`: heartbeat ${new Date().toISOString()}\n\n`);
    }
  }, 25_000);
  heartbeatTimer.unref();

  const unsubscribe = eventBus.subscribeAll((event, payload) => {
    if (res.writableEnded) return;
    if (cpoId !== undefined) {
      const eventCpoId = extractCpoIdFromEvent(event, payload);
      if (eventCpoId !== undefined && eventCpoId !== cpoId) {
        return;
      }
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  });

  const cleanup = () => {
    clearInterval(heartbeatTimer);
    unsubscribe();
  };

  req.on('close', cleanup);
  res.on('close', cleanup);
});

// ============================================================
// 2. Overview Dashboard
// ============================================================

apiRouter.get('/overview', (req, res) => {
  const cpoId = parseOptionalCpoId(req, res);
  if (cpoId === null) return;

  const stats = sessionRepo.getOverviewStats(cpoId);
  const activeSessions = sessionRepo.listAll({ status: 'ACTIVE', cpoId });

  res.json({
    kpis: {
      onlineChargers: stats.onlineChargers,
      totalChargers: stats.totalChargers,
      activeSessions: stats.activeSessions,
      totalEnergyKwh: stats.totalEnergyKwh,
      totalRevenueInr: stats.totalRevenueInr,
    },
    stationBreakdown: stats.stationBreakdown.map((item) => ({
      stationId: item.station_id,
      stationName: item.station_name,
      cpoName: item.cpo_name,
      energyKwh: item.energy_kwh,
      revenueInr: item.revenue_inr,
      sessionsCount: item.session_count,
    })),
    connectorDistribution: stats.connectorDistribution,
    activeSessions,
  });
});

// ============================================================
// 3. CPO Tenants
// ============================================================

apiRouter.get('/tenants', (_req, res) => {
  res.json(cpoRepo.listAll());
});

apiRouter.post('/tenants', (req, res) => {
  const data = parseBody(createTenantSchema, req, res);
  if (!data) return;

  const normalizedCode = data.code.toUpperCase();
  if (cpoRepo.getByCode(normalizedCode)) {
    res.status(409).json({ error: `Tenant with code "${normalizedCode}" already exists` });
    return;
  }

  try {
    const created = cpoRepo.create({
      name: data.name,
      code: normalizedCode,
      gstin: data.gstin.toUpperCase(),
      contact_email: data.contact_email ?? '',
      is_active: data.is_active === undefined ? 1 : Number(Boolean(data.is_active)),
    });
    res.status(201).json(created);
  } catch (err) {
    handleSqliteError(err, res, 'Failed to create CPO tenant');
  }
});

// ============================================================
// 4. Stations
// ============================================================

apiRouter.get('/stations', (req, res) => {
  const cpoId = parseOptionalCpoId(req, res);
  if (cpoId === null) return;
  res.json(stationRepo.listAll(cpoId));
});

apiRouter.post('/stations', (req, res) => {
  const data = parseBody(createStationSchema, req, res);
  if (!data) return;

  const cpo = cpoRepo.getById(data.cpo_id);
  if (!cpo) {
    res.status(404).json({ error: `CPO tenant ${data.cpo_id} not found` });
    return;
  }

  try {
    const created = stationRepo.create({
      cpo_id: data.cpo_id,
      name: data.name,
      address: data.address,
      city: data.city,
      state: data.state,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
    });
    res.status(201).json(created);
  } catch (err) {
    handleSqliteError(err, res, 'Failed to create station');
  }
});

// ============================================================
// 5. Chargers & Remote Commands
// ============================================================

apiRouter.get('/chargers', (req, res) => {
  const cpoId = parseOptionalCpoId(req, res);
  if (cpoId === null) return;
  res.json(chargerRepo.listAll(cpoId));
});

apiRouter.post('/chargers', (req, res) => {
  const data = parseBody(createChargerSchema, req, res);
  if (!data) return;

  const station = stationRepo.getById(data.station_id);
  if (!station) {
    res.status(404).json({ error: `Station ${data.station_id} not found` });
    return;
  }

  const resolvedCpoId = data.cpo_id ?? station.cpo_id;
  if (!cpoRepo.getById(resolvedCpoId)) {
    res.status(404).json({ error: `CPO tenant ${resolvedCpoId} not found` });
    return;
  }

  if (chargerRepo.getByChargePointId(data.charge_point_id)) {
    res.status(409).json({ error: `Charger "${data.charge_point_id}" already exists` });
    return;
  }

  let resolvedTariffId: number | null = data.tariff_id ?? null;
  if (resolvedTariffId !== null) {
    if (!tariffRepo.getById(resolvedTariffId)) {
      res.status(404).json({ error: `Tariff ${resolvedTariffId} not found` });
      return;
    }
  } else if (data.tariff_id === undefined) {
    resolvedTariffId = tariffRepo.getDefaultForCpo(resolvedCpoId)?.id ?? null;
  }

  const maxPower = data.max_power_kw ?? (data.charger_type === 'DC_FAST' ? 60 : 22);
  let connectors = data.connectors;
  if (!connectors || connectors.length === 0) {
    const count = data.connectors_count ?? 1;
    const defaultType =
      data.connector_type ?? (data.charger_type === 'DC_FAST' ? 'CCS2' : 'Type2');
    connectors = Array.from({ length: count }, (_, idx) => {
      const num = idx + 1;
      return {
        evse_id: data.ocpp_version === '1.6' ? 1 : num,
        connector_number: data.ocpp_version === '1.6' ? num : 1,
        connector_type: defaultType,
        max_power_kw: maxPower,
      };
    });
  }

  try {
    const created = chargerRepo.createWithConnectors({
      charge_point_id: data.charge_point_id,
      station_id: data.station_id,
      cpo_id: resolvedCpoId,
      tariff_id: resolvedTariffId,
      ocpp_version: data.ocpp_version,
      charger_type: data.charger_type,
      max_power_kw: maxPower,
      vendor: data.vendor,
      model: data.model,
      serial_number: data.serial_number,
      firmware_version: data.firmware_version,
      connectors,
    });
    res.status(201).json(created);
  } catch (err) {
    handleSqliteError(err, res, 'Failed to register charger');
  }
});

apiRouter.patch('/chargers/:id/tariff', (req, res) => {
  const chargerId = parsePositiveIntParam(req.params.id, 'id');
  if (chargerId === null) {
    res.status(400).json({ error: 'Invalid charger id' });
    return;
  }

  const data = parseBody(assignChargerTariffSchema, req, res);
  if (!data) return;

  const existing = chargerRepo.getById(chargerId);
  if (!existing) {
    res.status(404).json({ error: `Charger ${chargerId} not found` });
    return;
  }

  if (data.tariff_id !== null && !tariffRepo.getById(data.tariff_id)) {
    res.status(404).json({ error: `Tariff ${data.tariff_id} not found` });
    return;
  }

  const updated = chargerRepo.assignTariff(chargerId, data.tariff_id);
  res.json(updated);
});

apiRouter.post('/chargers/:chargePointId/remote-start', async (req, res) => {
  const chargePointId = req.params.chargePointId?.trim();
  if (!chargePointId) {
    res.status(400).json({ error: 'chargePointId is required' });
    return;
  }

  const data = parseBody(remoteStartSchema, req, res);
  if (!data) return;

  const charger = chargerRepo.getByChargePointId(chargePointId);
  if (!connectionRegistry.isConnected(chargePointId)) {
    if (!charger) {
      res.status(404).json({ error: `Charger "${chargePointId}" not found` });
      return;
    }
    res.status(409).json({
      error: `Charger "${chargePointId}" is offline (no active OCPP WebSocket connection)`,
    });
    return;
  }

  try {
    const response = await sendRemoteStart(chargePointId, {
      connectorNumber: data.connectorNumber ?? data.connectorId,
      evseId: data.evseId,
      idTag: data.idTag,
    });
    res.json({
      status: String(response.status ?? 'Accepted'),
      message: 'Remote start command sent',
      response,
    });
  } catch (err) {
    if (err instanceof OcppRpcError) {
      res.status(502).json({ error: err.message, code: err.code, details: err.details });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Remote start failed';
    const status = msg.includes('timeout') ? 504 : 400;
    res.status(status).json({ error: msg });
  }
});

apiRouter.post('/chargers/:chargePointId/remote-stop', async (req, res) => {
  const chargePointId = req.params.chargePointId?.trim();
  if (!chargePointId) {
    res.status(400).json({ error: 'chargePointId is required' });
    return;
  }

  const data = parseBody(remoteStopSchema, req, res);
  if (!data) return;

  const charger = chargerRepo.getByChargePointId(chargePointId);
  if (!connectionRegistry.isConnected(chargePointId)) {
    if (!charger) {
      res.status(404).json({ error: `Charger "${chargePointId}" not found` });
      return;
    }
    res.status(409).json({
      error: `Charger "${chargePointId}" is offline (no active OCPP WebSocket connection)`,
    });
    return;
  }

  try {
    const response = await sendRemoteStop(chargePointId, {
      sessionId: data.sessionId,
      externalTxId: data.externalTxId,
    });
    res.json({
      status: String(response.status ?? 'Accepted'),
      message: 'Remote stop command sent',
      response,
    });
  } catch (err) {
    if (err instanceof OcppRpcError) {
      res.status(502).json({ error: err.message, code: err.code, details: err.details });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Remote stop failed';
    if (msg.includes('No active transaction')) {
      res.status(404).json({ error: msg });
      return;
    }
    const status = msg.includes('timeout') ? 504 : 400;
    res.status(status).json({ error: msg });
  }
});

apiRouter.post('/chargers/:chargePointId/trigger-meter', async (req, res) => {
  const chargePointId = req.params.chargePointId?.trim();
  if (!chargePointId) {
    res.status(400).json({ error: 'chargePointId is required' });
    return;
  }

  if (!connectionRegistry.isConnected(chargePointId)) {
    res.status(409).json({
      error: `Charger "${chargePointId}" is offline (no active OCPP WebSocket connection)`,
    });
    return;
  }

  const rawConn = req.body?.connectorNumber;
  const connectorNumber =
    rawConn !== undefined && Number.isInteger(Number(rawConn)) && Number(rawConn) > 0
      ? Number(rawConn)
      : undefined;

  try {
    const response = await sendTriggerMeterValues(chargePointId, connectorNumber);
    res.json({
      status: String(response.status ?? 'Accepted'),
      message: 'TriggerMessage(MeterValues) sent',
      response,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'TriggerMessage failed';
    res.status(msg.includes('timeout') ? 504 : 400).json({ error: msg });
  }
});

apiRouter.post('/chargers/:chargePointId/sample-interval', async (req, res) => {
  const chargePointId = req.params.chargePointId?.trim();
  if (!chargePointId) {
    res.status(400).json({ error: 'chargePointId is required' });
    return;
  }

  if (!connectionRegistry.isConnected(chargePointId)) {
    res.status(409).json({
      error: `Charger "${chargePointId}" is offline (no active OCPP WebSocket connection)`,
    });
    return;
  }

  const seconds = Number(req.body?.seconds ?? 5);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 3600) {
    res.status(400).json({ error: 'seconds must be between 1 and 3600' });
    return;
  }

  try {
    const response = await sendMeterSampleInterval(chargePointId, seconds);
    res.json({
      status: String(response.status ?? 'Accepted'),
      message: `MeterValueSampleInterval updated to ${Math.round(seconds)}s`,
      response,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sample interval update failed';
    res.status(msg.includes('timeout') ? 504 : 400).json({ error: msg });
  }
});

// ============================================================
// 6. Sessions & GST Invoices
// ============================================================

apiRouter.get('/sessions', (req, res) => {
  const cpoId = parseOptionalCpoId(req, res);
  if (cpoId === null) return;

  let status: 'ACTIVE' | 'COMPLETED' | 'FAILED' | undefined;
  if (req.query.status !== undefined && req.query.status !== '') {
    const rawStatus = String(req.query.status).toUpperCase();
    if (rawStatus !== 'ACTIVE' && rawStatus !== 'COMPLETED' && rawStatus !== 'FAILED') {
      res.status(400).json({ error: 'Invalid status query parameter (expected ACTIVE, COMPLETED, or FAILED)' });
      return;
    }
    status = rawStatus;
  }

  let chargerId: number | undefined;
  if (req.query.chargerId !== undefined && req.query.chargerId !== '') {
    const parsed = Number(req.query.chargerId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      res.status(400).json({ error: 'Invalid chargerId query parameter' });
      return;
    }
    chargerId = parsed;
  }

  let limit: number | undefined;
  if (req.query.limit !== undefined && req.query.limit !== '') {
    const parsed = Number(req.query.limit);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      res.status(400).json({ error: 'Invalid limit query parameter' });
      return;
    }
    limit = Math.min(parsed, 500);
  }

  res.json(sessionRepo.listAll({ status, cpoId, chargerId, limit }));
});

apiRouter.get('/sessions/:id/invoice', (req, res) => {
  const sessionId = parsePositiveIntParam(req.params.id, 'id');
  if (sessionId === null) {
    res.status(400).json({ error: 'Invalid session id' });
    return;
  }

  const invoice = buildGstInvoice(sessionId);
  if (!invoice) {
    res.status(404).json({ error: `Session ${sessionId} not found` });
    return;
  }

  res.json(invoice);
});

// ============================================================
// 7. Tariffs & OCPP 2.1 SetDefaultTariff Push
// ============================================================

apiRouter.get('/tariffs', (req, res) => {
  const cpoId = parseOptionalCpoId(req, res);
  if (cpoId === null) return;
  res.json(tariffRepo.listAll(cpoId));
});

apiRouter.post('/tariffs', (req, res) => {
  const data = parseBody(createTariffSchema, req, res);
  if (!data) return;

  if (!cpoRepo.getById(data.cpo_id)) {
    res.status(404).json({ error: `CPO tenant ${data.cpo_id} not found` });
    return;
  }

  try {
    const created = tariffRepo.create({
      cpo_id: data.cpo_id,
      name: data.name,
      currency: data.currency ?? 'INR',
      base_rate_per_kwh: data.base_rate_per_kwh,
      peak_rate_per_kwh: data.peak_rate_per_kwh,
      peak_start_hour: data.peak_start_hour,
      peak_end_hour: data.peak_end_hour,
      gst_percent: data.gst_percent,
      is_default: data.is_default === undefined ? 0 : Number(Boolean(data.is_default)),
    });
    res.status(201).json(created);
  } catch (err) {
    handleSqliteError(err, res, 'Failed to create tariff');
  }
});

apiRouter.put('/tariffs/:id', (req, res) => {
  const tariffId = parsePositiveIntParam(req.params.id, 'id');
  if (tariffId === null) {
    res.status(400).json({ error: 'Invalid tariff id' });
    return;
  }

  const data = parseBody(updateTariffSchema, req, res);
  if (!data) return;

  const updated = tariffRepo.update(tariffId, {
    name: data.name,
    base_rate_per_kwh: data.base_rate_per_kwh,
    peak_rate_per_kwh: data.peak_rate_per_kwh,
    peak_start_hour: data.peak_start_hour,
    peak_end_hour: data.peak_end_hour,
    gst_percent: data.gst_percent,
    is_default: data.is_default === undefined ? undefined : Number(Boolean(data.is_default)),
  });

  if (!updated) {
    res.status(404).json({ error: `Tariff ${tariffId} not found` });
    return;
  }

  res.json(updated);
});

apiRouter.post('/tariffs/:id/push-21', async (req, res) => {
  const tariffId = parsePositiveIntParam(req.params.id, 'id');
  if (tariffId === null) {
    res.status(400).json({ error: 'Invalid tariff id' });
    return;
  }

  const tariff = tariffRepo.getById(tariffId);
  if (!tariff) {
    res.status(404).json({ error: `Tariff ${tariffId} not found` });
    return;
  }

  // Target connected OCPP 2.1 chargers explicitly assigned this tariff,
  // plus CPO default-tariff 2.1 chargers with no explicit tariff override.
  const assignedChargers = chargerRepo.listByTariffId(tariffId);
  const candidateMap = new Map(assignedChargers.map((ch) => [ch.charge_point_id, ch]));

  if (tariff.is_default === 1) {
    for (const ch of chargerRepo.listAll(tariff.cpo_id)) {
      if (ch.tariff_id === null) {
        candidateMap.set(ch.charge_point_id, ch);
      }
    }
  }

  const targets = Array.from(candidateMap.values()).filter((ch) => {
    const conn = connectionRegistry.get(ch.charge_point_id);
    const activeVersion = conn?.protocolVersion ?? ch.ocpp_version;
    return activeVersion === '2.1' && connectionRegistry.isConnected(ch.charge_point_id);
  });

  const results: Array<{ chargePointId: string; status: string; error?: string }> = [];
  let pushed = 0;

  for (const charger of targets) {
    try {
      const response = await sendSetDefaultTariff(charger.charge_point_id, tariff);
      const status = String(response.status ?? 'Accepted');
      results.push({ chargePointId: charger.charge_point_id, status });
      if (status !== 'Rejected') {
        pushed += 1;
      }
    } catch (err) {
      results.push({
        chargePointId: charger.charge_point_id,
        status: 'Error',
        error: err instanceof Error ? err.message : 'Failed to push tariff',
      });
    }
  }

  res.json({ pushed, results });
});

// ============================================================
// 8. EV Users & RFID Tags
// ============================================================

apiRouter.get('/users', (_req, res) => {
  res.json(userRepo.listAll());
});

apiRouter.post('/users', (req, res) => {
  const data = parseBody(createUserSchema, req, res);
  if (!data) return;

  if (userRepo.getByIdTag(data.id_tag)) {
    res.status(409).json({ error: `User with id_tag "${data.id_tag}" already exists` });
    return;
  }

  try {
    const created = userRepo.create({
      id_tag: data.id_tag,
      name: data.name,
      email: data.email ?? '',
      phone: data.phone ?? '',
      wallet_balance: data.wallet_balance ?? 0,
      is_blocked: data.is_blocked === undefined ? 0 : Number(Boolean(data.is_blocked)),
    });
    res.status(201).json(created);
  } catch (err) {
    handleSqliteError(err, res, 'Failed to create EV user');
  }
});

apiRouter.post('/users/:id/topup', (req, res) => {
  const userId = parsePositiveIntParam(req.params.id, 'id');
  if (userId === null) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }

  const data = parseBody(topupUserSchema, req, res);
  if (!data) return;

  const updated = userRepo.topUpWallet(userId, data.amount);
  if (!updated) {
    res.status(404).json({ error: `User ${userId} not found` });
    return;
  }

  res.json(updated);
});

apiRouter.patch('/users/:id/status', (req, res) => {
  const userId = parsePositiveIntParam(req.params.id, 'id');
  if (userId === null) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }

  const data = parseBody(updateUserStatusSchema, req, res);
  if (!data) return;

  const updated = userRepo.setBlockedStatus(userId, Boolean(data.is_blocked));
  if (!updated) {
    res.status(404).json({ error: `User ${userId} not found` });
    return;
  }

  res.json(updated);
});

// ============================================================
// 9. OCPP Logs Inspector
// ============================================================

apiRouter.get('/ocpp-logs', (req, res) => {
  const cpoId = parseOptionalCpoId(req, res);
  if (cpoId === null) return;

  const chargePointId =
    typeof req.query.chargePointId === 'string' && req.query.chargePointId.trim()
      ? req.query.chargePointId.trim()
      : undefined;

  const ocppVersion =
    typeof req.query.ocppVersion === 'string' && req.query.ocppVersion.trim()
      ? req.query.ocppVersion.trim()
      : undefined;

  let direction: 'IN' | 'OUT' | undefined;
  if (req.query.direction !== undefined && req.query.direction !== '') {
    const rawDir = String(req.query.direction).toUpperCase();
    if (rawDir !== 'IN' && rawDir !== 'OUT') {
      res.status(400).json({ error: 'Invalid direction query parameter (expected IN or OUT)' });
      return;
    }
    direction = rawDir;
  }

  const action =
    typeof req.query.action === 'string' && req.query.action.trim()
      ? req.query.action.trim()
      : undefined;

  const hideHeartbeat =
    req.query.hideHeartbeat === 'true' || req.query.hideHeartbeat === '1';

  let limit = 200;
  if (req.query.limit !== undefined && req.query.limit !== '') {
    const parsed = Number(req.query.limit);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      res.status(400).json({ error: 'Invalid limit query parameter' });
      return;
    }
    limit = Math.min(parsed, 1000);
  }

  const logs = ocppLogRepo.list({
    chargePointId,
    ocppVersion,
    direction,
    action,
    hideHeartbeat,
    cpoId,
    limit,
  });

  res.json(logs);
});
