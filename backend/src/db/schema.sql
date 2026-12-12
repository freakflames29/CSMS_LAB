-- CSMS Multi-CPO Database Schema (SQLite + WAL, zero ORM)

CREATE TABLE IF NOT EXISTS cpo_tenants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL UNIQUE,
    gstin TEXT NOT NULL,
    contact_email TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS stations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cpo_id INTEGER NOT NULL REFERENCES cpo_tenants(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT 'Kolkata',
    state TEXT NOT NULL DEFAULT 'West Bengal',
    latitude REAL,
    longitude REAL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS tariffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cpo_id INTEGER NOT NULL REFERENCES cpo_tenants(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    base_rate_per_kwh REAL NOT NULL,
    peak_rate_per_kwh REAL NOT NULL,
    peak_start_hour INTEGER NOT NULL DEFAULT 18,
    peak_end_hour INTEGER NOT NULL DEFAULT 22,
    gst_percent REAL NOT NULL DEFAULT 18.0,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS chargers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    charge_point_id TEXT NOT NULL UNIQUE,
    station_id INTEGER NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    cpo_id INTEGER NOT NULL REFERENCES cpo_tenants(id) ON DELETE RESTRICT,
    tariff_id INTEGER REFERENCES tariffs(id) ON DELETE SET NULL,
    ocpp_version TEXT NOT NULL DEFAULT '1.6' CHECK (ocpp_version IN ('1.6', '2.0.1', '2.1')),
    charger_type TEXT NOT NULL DEFAULT 'AC' CHECK (charger_type IN ('AC', 'DC_FAST')),
    max_power_kw REAL NOT NULL DEFAULT 22.0,
    vendor TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    serial_number TEXT NOT NULL DEFAULT '',
    firmware_version TEXT NOT NULL DEFAULT '',
    is_online INTEGER NOT NULL DEFAULT 0,
    last_heartbeat_at TEXT,
    boot_status TEXT NOT NULL DEFAULT 'Pending',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS connectors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    charger_id INTEGER NOT NULL REFERENCES chargers(id) ON DELETE CASCADE,
    evse_id INTEGER NOT NULL DEFAULT 1,
    connector_number INTEGER NOT NULL DEFAULT 1,
    connector_type TEXT NOT NULL DEFAULT 'Type2',
    max_power_kw REAL NOT NULL DEFAULT 22.0,
    status TEXT NOT NULL DEFAULT 'Available',
    error_code TEXT NOT NULL DEFAULT 'NoError',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(charger_id, evse_id, connector_number)
);

CREATE TABLE IF NOT EXISTS ev_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    id_tag TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    wallet_balance REAL NOT NULL DEFAULT 0.0,
    is_blocked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS charging_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    external_tx_id TEXT NOT NULL UNIQUE,
    charger_id INTEGER NOT NULL REFERENCES chargers(id) ON DELETE RESTRICT,
    connector_id INTEGER NOT NULL REFERENCES connectors(id) ON DELETE RESTRICT,
    cpo_id INTEGER NOT NULL REFERENCES cpo_tenants(id) ON DELETE RESTRICT,
    ev_user_id INTEGER REFERENCES ev_users(id) ON DELETE SET NULL,
    id_tag TEXT NOT NULL,
    tariff_id INTEGER REFERENCES tariffs(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'FAILED')),
    meter_start_kwh REAL NOT NULL DEFAULT 0.0,
    last_meter_kwh REAL NOT NULL DEFAULT 0.0,
    energy_kwh REAL NOT NULL DEFAULT 0.0,
    power_kw REAL NOT NULL DEFAULT 0.0,
    soc_percent REAL,
    voltage_v REAL,
    current_a REAL,
    last_meter_at TEXT,
    energy_cost REAL NOT NULL DEFAULT 0.0,
    gst_amount REAL NOT NULL DEFAULT 0.0,
    total_cost REAL NOT NULL DEFAULT 0.0,
    applied_rate_per_kwh REAL NOT NULL DEFAULT 0.0,
    is_peak_applied INTEGER NOT NULL DEFAULT 0,
    invoice_number TEXT UNIQUE,
    stop_reason TEXT,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ended_at TEXT
);

CREATE TABLE IF NOT EXISTS ocpp_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    charge_point_id TEXT NOT NULL,
    ocpp_version TEXT NOT NULL DEFAULT '1.6',
    direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
    message_type INTEGER NOT NULL,
    message_id TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Indexes for fast lookups and filtering
CREATE INDEX IF NOT EXISTS idx_stations_cpo_id ON stations(cpo_id);
CREATE INDEX IF NOT EXISTS idx_tariffs_cpo_id ON tariffs(cpo_id);
CREATE INDEX IF NOT EXISTS idx_chargers_station_id ON chargers(station_id);
CREATE INDEX IF NOT EXISTS idx_chargers_cpo_id ON chargers(cpo_id);
CREATE INDEX IF NOT EXISTS idx_chargers_charge_point_id ON chargers(charge_point_id);
CREATE INDEX IF NOT EXISTS idx_connectors_charger_id ON connectors(charger_id);
CREATE INDEX IF NOT EXISTS idx_ev_users_id_tag ON ev_users(id_tag);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON charging_sessions(status);
CREATE INDEX IF NOT EXISTS idx_sessions_charger_id ON charging_sessions(charger_id);
CREATE INDEX IF NOT EXISTS idx_sessions_cpo_id ON charging_sessions(cpo_id);
CREATE INDEX IF NOT EXISTS idx_sessions_external_tx_id ON charging_sessions(external_tx_id);
CREATE INDEX IF NOT EXISTS idx_sessions_ev_user_id ON charging_sessions(ev_user_id);
CREATE INDEX IF NOT EXISTS idx_ocpp_logs_cp_created ON ocpp_logs(charge_point_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ocpp_logs_action ON ocpp_logs(action);
