export type OcppVersion = '1.6' | '2.0.1' | '2.1';
export type ChargerType = 'AC' | 'DC_FAST';
export type SessionStatus = 'ACTIVE' | 'COMPLETED' | 'FAILED';
export type OcppDirection = 'IN' | 'OUT';
export type OcppMessageType = 2 | 3 | 4 | 5 | 6;

export type ConnectorStatus =
  | 'Available'
  | 'Preparing'
  | 'Charging'
  | 'SuspendedEVSE'
  | 'SuspendedEV'
  | 'Finishing'
  | 'Reserved'
  | 'Unavailable'
  | 'Faulted'
  | 'Occupied';

export interface CpoTenant {
  id: number;
  name: string;
  code: string;
  gstin: string;
  contact_email: string;
  is_active: number;
  created_at: string;
}

export interface Station {
  id: number;
  cpo_id: number;
  name: string;
  address: string;
  city: string;
  state: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
}

export interface StationWithDetails extends Station {
  cpo_name: string;
  cpo_code: string;
  charger_count: number;
  online_charger_count: number;
}

export interface Tariff {
  id: number;
  cpo_id: number;
  name: string;
  currency: string;
  base_rate_per_kwh: number;
  peak_rate_per_kwh: number;
  peak_start_hour: number;
  peak_end_hour: number;
  gst_percent: number;
  is_default: number;
  created_at: string;
}

export interface TariffWithCpo extends Tariff {
  cpo_name: string;
}

export interface Charger {
  id: number;
  charge_point_id: string;
  station_id: number;
  cpo_id: number;
  tariff_id: number | null;
  ocpp_version: OcppVersion;
  charger_type: ChargerType;
  max_power_kw: number;
  vendor: string;
  model: string;
  serial_number: string;
  firmware_version: string;
  is_online: number;
  last_heartbeat_at: string | null;
  boot_status: string;
  created_at: string;
}

export interface Connector {
  id: number;
  charger_id: number;
  evse_id: number;
  connector_number: number;
  connector_type: string;
  max_power_kw: number;
  status: string;
  error_code: string;
  updated_at: string;
}

export interface ChargerWithDetails extends Charger {
  station_name: string;
  cpo_name: string;
  cpo_code: string;
  tariff_name: string | null;
  connectors: Connector[];
}

export interface EvUser {
  id: number;
  id_tag: string;
  name: string;
  email: string;
  phone: string;
  wallet_balance: number;
  is_blocked: number;
  created_at: string;
}

export interface ChargingSession {
  id: number;
  external_tx_id: string;
  charger_id: number;
  connector_id: number;
  cpo_id: number;
  ev_user_id: number | null;
  id_tag: string;
  tariff_id: number | null;
  status: SessionStatus;
  meter_start_kwh: number;
  last_meter_kwh: number;
  energy_kwh: number;
  power_kw: number;
  soc_percent: number | null;
  voltage_v: number | null;
  current_a: number | null;
  last_meter_at: string | null;
  energy_cost: number;
  gst_amount: number;
  total_cost: number;
  applied_rate_per_kwh: number;
  is_peak_applied: number;
  invoice_number: string | null;
  stop_reason: string | null;
  started_at: string;
  updated_at: string;
  ended_at: string | null;
}

export interface ChargingSessionWithDetails extends ChargingSession {
  charge_point_id: string;
  ocpp_version: OcppVersion;
  charger_type: ChargerType;
  station_id: number;
  station_name: string;
  cpo_name: string;
  cpo_gstin: string;
  connector_number: number;
  evse_id: number;
  connector_type: string;
  user_name: string | null;
  user_wallet_balance: number | null;
  tariff_name: string | null;
  gst_percent: number | null;
  base_rate_per_kwh: number | null;
  peak_rate_per_kwh: number | null;
}

export interface OcppLog {
  id: number;
  charge_point_id: string;
  ocpp_version: string;
  direction: OcppDirection;
  message_type: number;
  message_id: string;
  action: string;
  payload: string;
  created_at: string;
}

export interface GstInvoice {
  invoice_number: string;
  session_id: number;
  external_tx_id: string;
  issued_at: string;
  cpo_name: string;
  cpo_code: string;
  cpo_gstin: string;
  cpo_email: string;
  station_name: string;
  station_address: string;
  charge_point_id: string;
  charger_type: ChargerType;
  ocpp_version: OcppVersion;
  user_name: string;
  id_tag: string;
  user_email: string;
  tariff_name: string;
  base_rate_per_kwh: number;
  peak_rate_per_kwh: number;
  applied_rate_per_kwh: number;
  is_peak_applied: boolean;
  energy_kwh: number;
  energy_charges: number;
  gst_percent: number;
  cgst_percent: number;
  cgst_amount: number;
  sgst_percent: number;
  sgst_amount: number;
  total_gst: number;
  total_paid: number;
  currency: string;
  started_at: string;
  ended_at: string | null;
  stop_reason: string | null;
}

// SSE Event Payloads
export interface ChargerStatusEvent {
  charge_point_id: string;
  charger_id: number;
  cpo_id: number;
  station_id: number;
  ocpp_version: OcppVersion;
  is_online: boolean;
  last_heartbeat_at: string | null;
  boot_status: string;
}

export interface ConnectorStatusEvent {
  connector_id: number;
  charger_id: number;
  charge_point_id: string;
  cpo_id: number;
  evse_id: number;
  connector_number: number;
  status: string;
  error_code: string;
  updated_at: string;
}

export interface SessionEventPayload {
  session: ChargingSessionWithDetails;
}

export interface OcppLogEvent {
  log: OcppLog;
}

export interface SseEventMap {
  charger_status: ChargerStatusEvent;
  connector_status: ConnectorStatusEvent;
  session_started: SessionEventPayload;
  session_updated: SessionEventPayload;
  session_ended: SessionEventPayload;
  ocpp_log: OcppLogEvent;
}

export type SseEventName = keyof SseEventMap;

// Overview & API helper types
export interface OverviewKpis {
  onlineChargers: number;
  totalChargers: number;
  activeSessions: number;
  totalEnergyKwh: number;
  totalRevenueInr: number;
}

export interface StationBreakdownItem {
  stationId: number;
  stationName: string;
  cpoName: string;
  energyKwh: number;
  revenueInr: number;
  sessionsCount: number;
}

export interface ConnectorDistributionItem {
  status: string;
  count: number;
}

export interface OverviewResponse {
  kpis: OverviewKpis;
  stationBreakdown: StationBreakdownItem[];
  connectorDistribution: ConnectorDistributionItem[];
  activeSessions: ChargingSessionWithDetails[];
}

export type NavTab = 'overview' | 'stations' | 'sessions' | 'tariffs-users' | 'ocpp-inspector';

export interface PageProps {
  selectedCpoId: number | null;
}
