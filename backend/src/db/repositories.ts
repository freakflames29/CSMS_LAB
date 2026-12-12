import type Database from 'better-sqlite3';
import { db } from './database.js';
import type {
  Charger,
  ChargerType,
  ChargerWithDetails,
  ChargingSession,
  ChargingSessionWithDetails,
  Connector,
  CpoTenant,
  EvUser,
  OcppDirection,
  OcppLog,
  OcppVersion,
  SessionStatus,
  Station,
  StationWithDetails,
  Tariff,
  TariffWithCpo,
} from '../types.js';

const stmtCache = new Map<string, Database.Statement>();

function prepare(sql: string): Database.Statement {
  let s = stmtCache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    stmtCache.set(sql, s);
  }
  return s;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ============================================================
// 1. CPO Tenants Repository
// ============================================================
export const cpoRepo = {
  listAll(): CpoTenant[] {
    return prepare('SELECT * FROM cpo_tenants ORDER BY id ASC').all() as CpoTenant[];
  },

  getById(id: number): CpoTenant | undefined {
    return prepare('SELECT * FROM cpo_tenants WHERE id = ?').get(id) as CpoTenant | undefined;
  },

  getByCode(code: string): CpoTenant | undefined {
    return prepare('SELECT * FROM cpo_tenants WHERE code = ?').get(code) as CpoTenant | undefined;
  },

  getDefault(): CpoTenant | undefined {
    return prepare('SELECT * FROM cpo_tenants WHERE is_active = 1 ORDER BY id ASC LIMIT 1').get() as
      | CpoTenant
      | undefined;
  },

  count(): number {
    const row = prepare('SELECT COUNT(*) AS count FROM cpo_tenants').get() as { count: number };
    return row.count;
  },

  create(input: {
    name: string;
    code: string;
    gstin: string;
    contact_email?: string;
    is_active?: number;
  }): CpoTenant {
    const info = prepare(
      `INSERT INTO cpo_tenants (name, code, gstin, contact_email, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      input.name,
      input.code,
      input.gstin,
      input.contact_email ?? '',
      input.is_active ?? 1,
      nowIso()
    );
    return this.getById(Number(info.lastInsertRowid))!;
  },
};

// ============================================================
// 2. Stations Repository
// ============================================================
export const stationRepo = {
  listAll(cpoId?: number): StationWithDetails[] {
    const baseSql = `
      SELECT
        s.*,
        c.name AS cpo_name,
        c.code AS cpo_code,
        COUNT(ch.id) AS charger_count,
        COALESCE(SUM(CASE WHEN ch.is_online = 1 THEN 1 ELSE 0 END), 0) AS online_charger_count
      FROM stations s
      JOIN cpo_tenants c ON c.id = s.cpo_id
      LEFT JOIN chargers ch ON ch.station_id = s.id
    `;
    if (cpoId !== undefined) {
      return prepare(
        `${baseSql} WHERE s.cpo_id = ? GROUP BY s.id ORDER BY s.id ASC`
      ).all(cpoId) as StationWithDetails[];
    }
    return prepare(`${baseSql} GROUP BY s.id ORDER BY s.id ASC`).all() as StationWithDetails[];
  },

  getById(id: number): StationWithDetails | undefined {
    return prepare(
      `SELECT
        s.*,
        c.name AS cpo_name,
        c.code AS cpo_code,
        COUNT(ch.id) AS charger_count,
        COALESCE(SUM(CASE WHEN ch.is_online = 1 THEN 1 ELSE 0 END), 0) AS online_charger_count
      FROM stations s
      JOIN cpo_tenants c ON c.id = s.cpo_id
      LEFT JOIN chargers ch ON ch.station_id = s.id
      WHERE s.id = ?
      GROUP BY s.id`
    ).get(id) as StationWithDetails | undefined;
  },

  getDefaultByCpo(cpoId: number): Station | undefined {
    return prepare('SELECT * FROM stations WHERE cpo_id = ? ORDER BY id ASC LIMIT 1').get(cpoId) as
      | Station
      | undefined;
  },

  create(input: {
    cpo_id: number;
    name: string;
    address: string;
    city?: string;
    state?: string;
    latitude?: number | null;
    longitude?: number | null;
  }): StationWithDetails {
    const info = prepare(
      `INSERT INTO stations (cpo_id, name, address, city, state, latitude, longitude, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.cpo_id,
      input.name,
      input.address,
      input.city ?? 'Kolkata',
      input.state ?? 'West Bengal',
      input.latitude ?? null,
      input.longitude ?? null,
      nowIso()
    );
    return this.getById(Number(info.lastInsertRowid))!;
  },
};

// ============================================================
// 3. Tariffs Repository
// ============================================================
export const tariffRepo = {
  listAll(cpoId?: number): TariffWithCpo[] {
    const baseSql = `
      SELECT t.*, c.name AS cpo_name
      FROM tariffs t
      JOIN cpo_tenants c ON c.id = t.cpo_id
    `;
    if (cpoId !== undefined) {
      return prepare(`${baseSql} WHERE t.cpo_id = ? ORDER BY t.id ASC`).all(cpoId) as TariffWithCpo[];
    }
    return prepare(`${baseSql} ORDER BY t.id ASC`).all() as TariffWithCpo[];
  },

  getById(id: number): TariffWithCpo | undefined {
    return prepare(
      `SELECT t.*, c.name AS cpo_name
       FROM tariffs t
       JOIN cpo_tenants c ON c.id = t.cpo_id
       WHERE t.id = ?`
    ).get(id) as TariffWithCpo | undefined;
  },

  getDefaultForCpo(cpoId: number): Tariff | undefined {
    const cpoDefault = prepare(
      'SELECT * FROM tariffs WHERE cpo_id = ? ORDER BY is_default DESC, id ASC LIMIT 1'
    ).get(cpoId) as Tariff | undefined;
    if (cpoDefault) return cpoDefault;
    return prepare('SELECT * FROM tariffs ORDER BY is_default DESC, id ASC LIMIT 1').get() as
      | Tariff
      | undefined;
  },

  create(input: {
    cpo_id: number;
    name: string;
    currency?: string;
    base_rate_per_kwh: number;
    peak_rate_per_kwh: number;
    peak_start_hour?: number;
    peak_end_hour?: number;
    gst_percent?: number;
    is_default?: number;
  }): TariffWithCpo {
    const info = prepare(
      `INSERT INTO tariffs (
        cpo_id, name, currency, base_rate_per_kwh, peak_rate_per_kwh,
        peak_start_hour, peak_end_hour, gst_percent, is_default, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.cpo_id,
      input.name,
      input.currency ?? 'INR',
      input.base_rate_per_kwh,
      input.peak_rate_per_kwh,
      input.peak_start_hour ?? 18,
      input.peak_end_hour ?? 22,
      input.gst_percent ?? 18.0,
      input.is_default ?? 0,
      nowIso()
    );
    return this.getById(Number(info.lastInsertRowid))!;
  },

  update(
    id: number,
    input: Partial<{
      name: string;
      base_rate_per_kwh: number;
      peak_rate_per_kwh: number;
      peak_start_hour: number;
      peak_end_hour: number;
      gst_percent: number;
      is_default: number;
    }>
  ): TariffWithCpo | undefined {
    const existing = this.getById(id);
    if (!existing) return undefined;

    prepare(
      `UPDATE tariffs
       SET name = ?,
           base_rate_per_kwh = ?,
           peak_rate_per_kwh = ?,
           peak_start_hour = ?,
           peak_end_hour = ?,
           gst_percent = ?,
           is_default = ?
       WHERE id = ?`
    ).run(
      input.name ?? existing.name,
      input.base_rate_per_kwh ?? existing.base_rate_per_kwh,
      input.peak_rate_per_kwh ?? existing.peak_rate_per_kwh,
      input.peak_start_hour ?? existing.peak_start_hour,
      input.peak_end_hour ?? existing.peak_end_hour,
      input.gst_percent ?? existing.gst_percent,
      input.is_default ?? existing.is_default,
      id
    );

    return this.getById(id);
  },
};

// ============================================================
// 4. Connectors Repository
// ============================================================
export const connectorRepo = {
  listByChargerId(chargerId: number): Connector[] {
    return prepare(
      'SELECT * FROM connectors WHERE charger_id = ? ORDER BY evse_id ASC, connector_number ASC'
    ).all(chargerId) as Connector[];
  },

  getById(id: number): Connector | undefined {
    return prepare('SELECT * FROM connectors WHERE id = ?').get(id) as Connector | undefined;
  },

  getByChargerAndNumbers(
    chargerId: number,
    connectorNumber: number,
    evseId?: number
  ): Connector | undefined {
    if (evseId !== undefined) {
      const exact = prepare(
        'SELECT * FROM connectors WHERE charger_id = ? AND evse_id = ? AND connector_number = ?'
      ).get(chargerId, evseId, connectorNumber) as Connector | undefined;
      if (exact) return exact;
    }
    return prepare(
      'SELECT * FROM connectors WHERE charger_id = ? AND connector_number = ? ORDER BY evse_id ASC LIMIT 1'
    ).get(chargerId, connectorNumber) as Connector | undefined;
  },

  upsertStatus(input: {
    charger_id: number;
    evse_id?: number;
    connector_number: number;
    status: string;
    error_code?: string;
    connector_type?: string;
    max_power_kw?: number;
  }): Connector {
    const evseId = input.evse_id ?? 1;
    const now = nowIso();
    const existing = this.getByChargerAndNumbers(input.charger_id, input.connector_number, evseId);

    if (existing) {
      prepare(
        `UPDATE connectors
         SET status = ?, error_code = ?, updated_at = ?
         WHERE id = ?`
      ).run(input.status, input.error_code ?? 'NoError', now, existing.id);
      return this.getById(existing.id)!;
    }

    const info = prepare(
      `INSERT INTO connectors (
        charger_id, evse_id, connector_number, connector_type, max_power_kw, status, error_code, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.charger_id,
      evseId,
      input.connector_number,
      input.connector_type ?? 'Type2',
      input.max_power_kw ?? 22.0,
      input.status,
      input.error_code ?? 'NoError',
      now
    );
    return this.getById(Number(info.lastInsertRowid))!;
  },

  markAllStatusForCharger(chargerId: number, status: string, errorCode = 'NoError'): Connector[] {
    const now = nowIso();
    prepare(
      'UPDATE connectors SET status = ?, error_code = ?, updated_at = ? WHERE charger_id = ?'
    ).run(status, errorCode, now, chargerId);
    return this.listByChargerId(chargerId);
  },
};

// ============================================================
// 5. Chargers Repository
// ============================================================
type ChargerRow = Charger & {
  station_name: string;
  cpo_name: string;
  cpo_code: string;
  tariff_name: string | null;
};

function attachConnectors(row: ChargerRow | undefined): ChargerWithDetails | undefined {
  if (!row) return undefined;
  return {
    ...row,
    connectors: connectorRepo.listByChargerId(row.id),
  };
}

function attachConnectorsMany(rows: ChargerRow[]): ChargerWithDetails[] {
  if (rows.length === 0) return [];
  const allConnectors = prepare(
    'SELECT * FROM connectors ORDER BY charger_id ASC, evse_id ASC, connector_number ASC'
  ).all() as Connector[];
  const byCharger = new Map<number, Connector[]>();
  for (const conn of allConnectors) {
    const list = byCharger.get(conn.charger_id);
    if (list) list.push(conn);
    else byCharger.set(conn.charger_id, [conn]);
  }
  return rows.map((row) => ({
    ...row,
    connectors: byCharger.get(row.id) ?? [],
  }));
}

const CHARGER_SELECT_SQL = `
  SELECT
    ch.*,
    s.name AS station_name,
    c.name AS cpo_name,
    c.code AS cpo_code,
    t.name AS tariff_name
  FROM chargers ch
  JOIN stations s ON s.id = ch.station_id
  JOIN cpo_tenants c ON c.id = ch.cpo_id
  LEFT JOIN tariffs t ON t.id = ch.tariff_id
`;

export const chargerRepo = {
  listAll(cpoId?: number): ChargerWithDetails[] {
    const rows =
      cpoId !== undefined
        ? (prepare(`${CHARGER_SELECT_SQL} WHERE ch.cpo_id = ? ORDER BY ch.id ASC`).all(
            cpoId
          ) as ChargerRow[])
        : (prepare(`${CHARGER_SELECT_SQL} ORDER BY ch.id ASC`).all() as ChargerRow[]);
    return attachConnectorsMany(rows);
  },

  getById(id: number): ChargerWithDetails | undefined {
    const row = prepare(`${CHARGER_SELECT_SQL} WHERE ch.id = ?`).get(id) as
      | ChargerRow
      | undefined;
    return attachConnectors(row);
  },

  getByChargePointId(chargePointId: string): ChargerWithDetails | undefined {
    const row = prepare(`${CHARGER_SELECT_SQL} WHERE ch.charge_point_id = ?`).get(
      chargePointId
    ) as ChargerRow | undefined;
    return attachConnectors(row);
  },

  listByTariffId(tariffId: number): ChargerWithDetails[] {
    const rows = prepare(`${CHARGER_SELECT_SQL} WHERE ch.tariff_id = ? ORDER BY ch.id ASC`).all(
      tariffId
    ) as ChargerRow[];
    return attachConnectorsMany(rows);
  },

  createWithConnectors(input: {
    charge_point_id: string;
    station_id: number;
    cpo_id: number;
    tariff_id?: number | null;
    ocpp_version?: OcppVersion;
    charger_type?: ChargerType;
    max_power_kw?: number;
    vendor?: string;
    model?: string;
    serial_number?: string;
    firmware_version?: string;
    boot_status?: string;
    is_online?: number;
    connectors?: Array<{
      evse_id?: number;
      connector_number: number;
      connector_type?: string;
      max_power_kw?: number;
      status?: string;
    }>;
  }): ChargerWithDetails {
    const tx = db.transaction(() => {
      const now = nowIso();
      const chargerType = input.charger_type ?? 'AC';
      const maxPower = input.max_power_kw ?? (chargerType === 'DC_FAST' ? 60.0 : 22.0);
      const info = prepare(
        `INSERT INTO chargers (
          charge_point_id, station_id, cpo_id, tariff_id, ocpp_version, charger_type,
          max_power_kw, vendor, model, serial_number, firmware_version,
          is_online, last_heartbeat_at, boot_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        input.charge_point_id,
        input.station_id,
        input.cpo_id,
        input.tariff_id ?? null,
        input.ocpp_version ?? '1.6',
        chargerType,
        maxPower,
        input.vendor ?? '',
        input.model ?? '',
        input.serial_number ?? '',
        input.firmware_version ?? '',
        input.is_online ?? 0,
        input.is_online ? now : null,
        input.boot_status ?? 'Pending',
        now
      );

      const chargerId = Number(info.lastInsertRowid);
      const connectorsToCreate =
        input.connectors && input.connectors.length > 0
          ? input.connectors
          : [
              {
                evse_id: 1,
                connector_number: 1,
                connector_type: chargerType === 'DC_FAST' ? 'CCS2' : 'Type2',
                max_power_kw: maxPower,
                status: 'Available',
              },
            ];

      for (const conn of connectorsToCreate) {
        prepare(
          `INSERT INTO connectors (
            charger_id, evse_id, connector_number, connector_type, max_power_kw, status, error_code, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'NoError', ?)`
        ).run(
          chargerId,
          conn.evse_id ?? 1,
          conn.connector_number,
          conn.connector_type ?? (chargerType === 'DC_FAST' ? 'CCS2' : 'Type2'),
          conn.max_power_kw ?? maxPower,
          conn.status ?? 'Available',
          now
        );
      }

      return chargerId;
    });

    const newId = tx();
    return this.getById(newId)!;
  },

  autoRegisterCharger(input: {
    charge_point_id: string;
    ocpp_version: OcppVersion;
    vendor?: string;
    model?: string;
    serial_number?: string;
    firmware_version?: string;
    boot_status?: 'Accepted' | 'Pending' | 'Rejected';
  }): ChargerWithDetails {
    const existing = this.getByChargePointId(input.charge_point_id);
    if (existing) {
      return this.updateBootInfo(input.charge_point_id, {
        ocpp_version: input.ocpp_version,
        vendor: input.vendor,
        model: input.model,
        serial_number: input.serial_number,
        firmware_version: input.firmware_version,
        boot_status: input.boot_status ?? 'Accepted',
        is_online: 1,
        last_heartbeat_at: nowIso(),
      })!;
    }

    const tx = db.transaction(() => {
      let defaultCpo = cpoRepo.getDefault();
      if (!defaultCpo) {
        defaultCpo = cpoRepo.create({
          name: 'Connected OCPP Network',
          code: 'LIVE-CPO',
          gstin: '',
          contact_email: '',
          is_active: 1,
        });
      }
      let defaultStation = stationRepo.getDefaultByCpo(defaultCpo.id);
      if (!defaultStation) {
        const allStations = stationRepo.listAll();
        defaultStation = allStations[0];
      }
      if (!defaultStation) {
        defaultStation = stationRepo.create({
          cpo_id: defaultCpo.id,
          name: 'Socket-Connected Chargers',
          address: 'Auto-registered via OCPP WebSocket',
          city: '',
          state: '',
          latitude: 0,
          longitude: 0,
        });
      }
      let defaultTariff = tariffRepo.getDefaultForCpo(defaultCpo.id);
      if (!defaultTariff) {
        defaultTariff = tariffRepo.create({
          cpo_id: defaultCpo.id,
          name: 'Default Standard Tariff',
          currency: 'INR',
          base_rate_per_kwh: 12,
          peak_rate_per_kwh: 12,
          peak_start_hour: 18,
          peak_end_hour: 22,
          gst_percent: 18,
          is_default: 1,
        });
      }
      const isDc = input.ocpp_version !== '1.6';

      return this.createWithConnectors({
        charge_point_id: input.charge_point_id,
        station_id: defaultStation.id,
        cpo_id: defaultCpo.id,
        tariff_id: defaultTariff.id,
        ocpp_version: input.ocpp_version,
        charger_type: isDc ? 'DC_FAST' : 'AC',
        max_power_kw: isDc ? 60.0 : 22.0,
        vendor: input.vendor ?? 'Unknown Vendor',
        model: input.model ?? `OCPP-${input.ocpp_version}`,
        serial_number: input.serial_number ?? '',
        firmware_version: input.firmware_version ?? '',
        boot_status: input.boot_status ?? 'Accepted',
        is_online: 1,
        connectors: [
          {
            evse_id: 1,
            connector_number: 1,
            connector_type: isDc ? 'CCS2' : 'Type2',
            max_power_kw: isDc ? 60.0 : 22.0,
            status: 'Available',
          },
        ],
      });
    });

    return tx();
  },

  updateConnectionStatus(
    chargePointId: string,
    isOnline: boolean,
    ocppVersion?: OcppVersion
  ): ChargerWithDetails | undefined {
    const existing = this.getByChargePointId(chargePointId);
    if (!existing) return undefined;
    const now = nowIso();
    prepare(
      `UPDATE chargers
       SET is_online = ?,
           ocpp_version = COALESCE(?, ocpp_version),
           last_heartbeat_at = CASE WHEN ? = 1 THEN ? ELSE last_heartbeat_at END
       WHERE charge_point_id = ?`
    ).run(isOnline ? 1 : 0, ocppVersion ?? null, isOnline ? 1 : 0, now, chargePointId);
    return this.getByChargePointId(chargePointId);
  },

  updateBootInfo(
    chargePointId: string,
    info: {
      ocpp_version?: OcppVersion;
      vendor?: string;
      model?: string;
      serial_number?: string;
      firmware_version?: string;
      boot_status?: string;
      is_online?: number;
      last_heartbeat_at?: string;
    }
  ): ChargerWithDetails | undefined {
    const existing = this.getByChargePointId(chargePointId);
    if (!existing) return undefined;

    prepare(
      `UPDATE chargers
       SET ocpp_version = ?,
           vendor = ?,
           model = ?,
           serial_number = ?,
           firmware_version = ?,
           boot_status = ?,
           is_online = ?,
           last_heartbeat_at = ?
       WHERE charge_point_id = ?`
    ).run(
      info.ocpp_version ?? existing.ocpp_version,
      info.vendor ?? existing.vendor,
      info.model ?? existing.model,
      info.serial_number ?? existing.serial_number,
      info.firmware_version ?? existing.firmware_version,
      info.boot_status ?? existing.boot_status,
      info.is_online ?? existing.is_online,
      info.last_heartbeat_at ?? existing.last_heartbeat_at,
      chargePointId
    );
    return this.getByChargePointId(chargePointId);
  },

  updateHeartbeat(chargePointId: string, timestamp = nowIso()): ChargerWithDetails | undefined {
    prepare(
      `UPDATE chargers
       SET is_online = 1, last_heartbeat_at = ?
       WHERE charge_point_id = ?`
    ).run(timestamp, chargePointId);
    return this.getByChargePointId(chargePointId);
  },

  assignTariff(chargerId: number, tariffId: number | null): ChargerWithDetails | undefined {
    prepare('UPDATE chargers SET tariff_id = ? WHERE id = ?').run(tariffId, chargerId);
    return this.getById(chargerId);
  },

  markAllOffline(): void {
    prepare('UPDATE chargers SET is_online = 0').run();
  },
};

// ============================================================
// 6. EV Users Repository
// ============================================================
export const userRepo = {
  listAll(): EvUser[] {
    return prepare('SELECT * FROM ev_users ORDER BY id ASC').all() as EvUser[];
  },

  getById(id: number): EvUser | undefined {
    return prepare('SELECT * FROM ev_users WHERE id = ?').get(id) as EvUser | undefined;
  },

  getByIdTag(idTag: string): EvUser | undefined {
    return prepare('SELECT * FROM ev_users WHERE id_tag = ?').get(idTag) as EvUser | undefined;
  },

  create(input: {
    id_tag: string;
    name: string;
    email?: string;
    phone?: string;
    wallet_balance?: number;
    is_blocked?: number;
  }): EvUser {
    const info = prepare(
      `INSERT INTO ev_users (id_tag, name, email, phone, wallet_balance, is_blocked, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.id_tag,
      input.name,
      input.email ?? '',
      input.phone ?? '',
      Math.round((input.wallet_balance ?? 0) * 100) / 100,
      input.is_blocked ?? 0,
      nowIso()
    );
    return this.getById(Number(info.lastInsertRowid))!;
  },

  topUpWallet(userId: number, amount: number): EvUser | undefined {
    const tx = db.transaction(() => {
      const existing = this.getById(userId);
      if (!existing) return undefined;
      prepare(
        'UPDATE ev_users SET wallet_balance = ROUND(wallet_balance + ?, 2) WHERE id = ?'
      ).run(amount, userId);
      return this.getById(userId);
    });
    return tx();
  },

  setBlockedStatus(userId: number, isBlocked: boolean): EvUser | undefined {
    const existing = this.getById(userId);
    if (!existing) return undefined;
    prepare('UPDATE ev_users SET is_blocked = ? WHERE id = ?').run(isBlocked ? 1 : 0, userId);
    return this.getById(userId);
  },

  deductBalance(userId: number, amount: number): EvUser | undefined {
    const existing = this.getById(userId);
    if (!existing) return undefined;
    prepare(
      'UPDATE ev_users SET wallet_balance = ROUND(wallet_balance - ?, 2) WHERE id = ?'
    ).run(amount, userId);
    return this.getById(userId);
  },
};

// ============================================================
// 7. Charging Sessions Repository
// ============================================================
const SESSION_SELECT_SQL = `
  SELECT
    cs.*,
    ch.charge_point_id,
    ch.ocpp_version,
    ch.charger_type,
    ch.station_id,
    s.name AS station_name,
    c.name AS cpo_name,
    c.gstin AS cpo_gstin,
    conn.connector_number,
    conn.evse_id,
    conn.connector_type,
    u.name AS user_name,
    u.wallet_balance AS user_wallet_balance,
    t.name AS tariff_name,
    t.gst_percent,
    t.base_rate_per_kwh,
    t.peak_rate_per_kwh
  FROM charging_sessions cs
  JOIN chargers ch ON ch.id = cs.charger_id
  JOIN stations s ON s.id = ch.station_id
  JOIN cpo_tenants c ON c.id = cs.cpo_id
  JOIN connectors conn ON conn.id = cs.connector_id
  LEFT JOIN ev_users u ON u.id = cs.ev_user_id
  LEFT JOIN tariffs t ON t.id = cs.tariff_id
`;

export const sessionRepo = {
  listAll(filters?: {
    status?: SessionStatus;
    cpoId?: number;
    chargerId?: number;
    limit?: number;
  }): ChargingSessionWithDetails[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.status) {
      clauses.push('cs.status = ?');
      params.push(filters.status);
    }
    if (filters?.cpoId !== undefined) {
      clauses.push('cs.cpo_id = ?');
      params.push(filters.cpoId);
    }
    if (filters?.chargerId !== undefined) {
      clauses.push('cs.charger_id = ?');
      params.push(filters.chargerId);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filters?.limit ? `LIMIT ?` : '';
    if (filters?.limit) {
      params.push(filters.limit);
    }

    return prepare(
      `${SESSION_SELECT_SQL} ${where} ORDER BY cs.started_at DESC, cs.id DESC ${limitSql}`
    ).all(...params) as ChargingSessionWithDetails[];
  },

  getById(id: number): ChargingSessionWithDetails | undefined {
    return prepare(`${SESSION_SELECT_SQL} WHERE cs.id = ?`).get(id) as
      | ChargingSessionWithDetails
      | undefined;
  },

  getRawById(id: number): ChargingSession | undefined {
    return prepare('SELECT * FROM charging_sessions WHERE id = ?').get(id) as
      | ChargingSession
      | undefined;
  },

  getByExternalTxId(externalTxId: string): ChargingSessionWithDetails | undefined {
    return prepare(`${SESSION_SELECT_SQL} WHERE cs.external_tx_id = ?`).get(externalTxId) as
      | ChargingSessionWithDetails
      | undefined;
  },

  getActiveByChargerAndConnector(
    chargerId: number,
    connectorId?: number
  ): ChargingSessionWithDetails | undefined {
    if (connectorId !== undefined) {
      return prepare(
        `${SESSION_SELECT_SQL} WHERE cs.charger_id = ? AND cs.connector_id = ? AND cs.status = 'ACTIVE' ORDER BY cs.id DESC LIMIT 1`
      ).get(chargerId, connectorId) as ChargingSessionWithDetails | undefined;
    }
    return prepare(
      `${SESSION_SELECT_SQL} WHERE cs.charger_id = ? AND cs.status = 'ACTIVE' ORDER BY cs.id DESC LIMIT 1`
    ).get(chargerId) as ChargingSessionWithDetails | undefined;
  },

  create(input: {
    external_tx_id: string;
    charger_id: number;
    connector_id: number;
    cpo_id: number;
    ev_user_id: number | null;
    id_tag: string;
    tariff_id: number | null;
    meter_start_kwh: number;
    applied_rate_per_kwh?: number;
    is_peak_applied?: number;
    started_at?: string;
  }): ChargingSessionWithDetails {
    const now = input.started_at ?? nowIso();
    const info = prepare(
      `INSERT INTO charging_sessions (
        external_tx_id, charger_id, connector_id, cpo_id, ev_user_id, id_tag, tariff_id,
        status, meter_start_kwh, last_meter_kwh, energy_kwh, power_kw, soc_percent,
        energy_cost, gst_amount, total_cost, applied_rate_per_kwh, is_peak_applied,
        started_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, 0, 0, NULL, 0, 0, 0, ?, ?, ?, ?)`
    ).run(
      input.external_tx_id,
      input.charger_id,
      input.connector_id,
      input.cpo_id,
      input.ev_user_id,
      input.id_tag,
      input.tariff_id,
      input.meter_start_kwh,
      input.meter_start_kwh,
      input.applied_rate_per_kwh ?? 0,
      input.is_peak_applied ?? 0,
      now,
      now
    );
    return this.getById(Number(info.lastInsertRowid))!;
  },

  updateMeterAndBilling(
    id: number,
    input: {
      last_meter_kwh: number;
      energy_kwh: number;
      power_kw: number;
      soc_percent: number | null;
      voltage_v?: number | null;
      current_a?: number | null;
      last_meter_at?: string | null;
      energy_cost: number;
      gst_amount: number;
      total_cost: number;
      applied_rate_per_kwh: number;
      is_peak_applied: number;
      updated_at?: string;
    }
  ): ChargingSessionWithDetails | undefined {
    prepare(
      `UPDATE charging_sessions
       SET last_meter_kwh = ?,
           energy_kwh = ?,
           power_kw = ?,
           soc_percent = COALESCE(?, soc_percent),
           voltage_v = COALESCE(?, voltage_v),
           current_a = COALESCE(?, current_a),
           last_meter_at = COALESCE(?, last_meter_at),
           energy_cost = ?,
           gst_amount = ?,
           total_cost = ?,
           applied_rate_per_kwh = ?,
           is_peak_applied = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      input.last_meter_kwh,
      input.energy_kwh,
      input.power_kw,
      input.soc_percent,
      input.voltage_v ?? null,
      input.current_a ?? null,
      input.last_meter_at ?? null,
      input.energy_cost,
      input.gst_amount,
      input.total_cost,
      input.applied_rate_per_kwh,
      input.is_peak_applied,
      input.updated_at ?? nowIso(),
      id
    );
    return this.getById(id);
  },

  markCompleted(
    id: number,
    input: {
      last_meter_kwh: number;
      energy_kwh: number;
      energy_cost: number;
      gst_amount: number;
      total_cost: number;
      applied_rate_per_kwh: number;
      is_peak_applied: number;
      invoice_number: string;
      stop_reason?: string | null;
      ended_at?: string;
    }
  ): ChargingSessionWithDetails | undefined {
    const now = input.ended_at ?? nowIso();
    prepare(
      `UPDATE charging_sessions
       SET status = 'COMPLETED',
           last_meter_kwh = ?,
           energy_kwh = ?,
           power_kw = 0,
           energy_cost = ?,
           gst_amount = ?,
           total_cost = ?,
           applied_rate_per_kwh = ?,
           is_peak_applied = ?,
           invoice_number = ?,
           stop_reason = ?,
           updated_at = ?,
           ended_at = ?
       WHERE id = ?`
    ).run(
      input.last_meter_kwh,
      input.energy_kwh,
      input.energy_cost,
      input.gst_amount,
      input.total_cost,
      input.applied_rate_per_kwh,
      input.is_peak_applied,
      input.invoice_number,
      input.stop_reason ?? 'Remote',
      now,
      now,
      id
    );
    return this.getById(id);
  },

  getOverviewStats(cpoId?: number): {
    onlineChargers: number;
    totalChargers: number;
    activeSessions: number;
    completedSessions: number;
    totalEnergyKwh: number;
    totalRevenueInr: number;
    connectorDistribution: Array<{ status: string; count: number }>;
    stationBreakdown: Array<{
      station_id: number;
      station_name: string;
      cpo_name: string;
      session_count: number;
      energy_kwh: number;
      revenue_inr: number;
    }>;
  } {
    const cpoFilterChargers = cpoId !== undefined ? 'WHERE cpo_id = ?' : '';
    const cpoFilterSessions = cpoId !== undefined ? 'WHERE cpo_id = ?' : '';
    const cpoArgs = cpoId !== undefined ? [cpoId] : [];

    const chargerStats = prepare(
      `SELECT
        COUNT(*) AS totalChargers,
        COALESCE(SUM(CASE WHEN is_online = 1 THEN 1 ELSE 0 END), 0) AS onlineChargers
       FROM chargers ${cpoFilterChargers}`
    ).get(...cpoArgs) as { totalChargers: number; onlineChargers: number };

    const sessionStats = prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS activeSessions,
        COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completedSessions,
        ROUND(COALESCE(SUM(energy_kwh), 0), 4) AS totalEnergyKwh,
        ROUND(COALESCE(SUM(total_cost), 0), 2) AS totalRevenueInr
       FROM charging_sessions ${cpoFilterSessions}`
    ).get(...cpoArgs) as {
      activeSessions: number;
      completedSessions: number;
      totalEnergyKwh: number;
      totalRevenueInr: number;
    };

    const connectorDistribution = (
      cpoId !== undefined
        ? prepare(
            `SELECT conn.status, COUNT(*) AS count
             FROM connectors conn
             JOIN chargers ch ON ch.id = conn.charger_id
             WHERE ch.cpo_id = ?
             GROUP BY conn.status`
          ).all(cpoId)
        : prepare('SELECT status, COUNT(*) AS count FROM connectors GROUP BY status').all()
    ) as Array<{ status: string; count: number }>;

    const stationBreakdown = (
      cpoId !== undefined
        ? prepare(
            `SELECT
              s.id AS station_id,
              s.name AS station_name,
              c.name AS cpo_name,
              COUNT(cs.id) AS session_count,
              ROUND(COALESCE(SUM(cs.energy_kwh), 0), 3) AS energy_kwh,
              ROUND(COALESCE(SUM(cs.total_cost), 0), 2) AS revenue_inr
             FROM stations s
             JOIN cpo_tenants c ON c.id = s.cpo_id
             LEFT JOIN chargers ch ON ch.station_id = s.id
             LEFT JOIN charging_sessions cs ON cs.charger_id = ch.id
             WHERE s.cpo_id = ?
             GROUP BY s.id
             ORDER BY s.id ASC`
          ).all(cpoId)
        : prepare(
            `SELECT
              s.id AS station_id,
              s.name AS station_name,
              c.name AS cpo_name,
              COUNT(cs.id) AS session_count,
              ROUND(COALESCE(SUM(cs.energy_kwh), 0), 3) AS energy_kwh,
              ROUND(COALESCE(SUM(cs.total_cost), 0), 2) AS revenue_inr
             FROM stations s
             JOIN cpo_tenants c ON c.id = s.cpo_id
             LEFT JOIN chargers ch ON ch.station_id = s.id
             LEFT JOIN charging_sessions cs ON cs.charger_id = ch.id
             GROUP BY s.id
             ORDER BY s.id ASC`
          ).all()
    ) as Array<{
      station_id: number;
      station_name: string;
      cpo_name: string;
      session_count: number;
      energy_kwh: number;
      revenue_inr: number;
    }>;

    return {
      ...chargerStats,
      ...sessionStats,
      connectorDistribution,
      stationBreakdown,
    };
  },
};

// ============================================================
// 8. OCPP Logs Repository
// ============================================================
export const ocppLogRepo = {
  insert(input: {
    charge_point_id: string;
    ocpp_version: string;
    direction: OcppDirection;
    message_type: number;
    message_id: string;
    action: string;
    payload: string;
  }): OcppLog {
    const now = nowIso();
    const info = prepare(
      `INSERT INTO ocpp_logs (
        charge_point_id, ocpp_version, direction, message_type, message_id, action, payload, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.charge_point_id,
      input.ocpp_version,
      input.direction,
      input.message_type,
      input.message_id,
      input.action,
      input.payload,
      now
    );
    return prepare('SELECT * FROM ocpp_logs WHERE id = ?').get(Number(info.lastInsertRowid)) as OcppLog;
  },

  list(filters?: {
    chargePointId?: string;
    ocppVersion?: string;
    direction?: OcppDirection;
    action?: string;
    hideHeartbeat?: boolean;
    cpoId?: number;
    limit?: number;
  }): OcppLog[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.chargePointId) {
      clauses.push('l.charge_point_id = ?');
      params.push(filters.chargePointId);
    }
    if (filters?.ocppVersion) {
      clauses.push('l.ocpp_version = ?');
      params.push(filters.ocppVersion);
    }
    if (filters?.direction) {
      clauses.push('l.direction = ?');
      params.push(filters.direction);
    }
    if (filters?.action) {
      clauses.push('l.action = ?');
      params.push(filters.action);
    }
    if (filters?.hideHeartbeat) {
      clauses.push("l.action != 'Heartbeat'");
    }
    if (filters?.cpoId !== undefined) {
      clauses.push('ch.cpo_id = ?');
      params.push(filters.cpoId);
    }

    const joinSql =
      filters?.cpoId !== undefined
        ? 'LEFT JOIN chargers ch ON ch.charge_point_id = l.charge_point_id'
        : '';
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 1000);
    params.push(limit);

    return prepare(
      `SELECT l.* FROM ocpp_logs l ${joinSql} ${whereSql} ORDER BY l.id DESC LIMIT ?`
    ).all(...params) as OcppLog[];
  },
};
