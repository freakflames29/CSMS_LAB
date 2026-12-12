import type {
  ChargerWithDetails,
  CpoTenant,
  ChargingSessionWithDetails,
  EvUser,
  GstInvoice,
  OcppLog,
  OcppVersion,
  OverviewResponse,
  SessionStatus,
  StationWithDetails,
  TariffWithCpo,
} from '@/types';

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }

  if (!res.ok) {
    const errObj = json as { error?: string; message?: string; details?: unknown } | null;
    const msg =
      errObj?.error || errObj?.message || `Request failed with status ${res.status}`;
    throw new ApiError(msg, res.status, errObj?.details ?? json);
  }

  return json as T;
}

function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export interface CreateTenantInput {
  name: string;
  code: string;
  gstin: string;
  contact_email?: string;
}

export interface CreateStationInput {
  cpo_id: number;
  name: string;
  address: string;
  city: string;
  state: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface CreateChargerInput {
  charge_point_id: string;
  station_id: number;
  cpo_id?: number;
  tariff_id?: number | null;
  ocpp_version: OcppVersion;
  charger_type: 'AC' | 'DC_FAST';
  max_power_kw?: number;
  vendor?: string;
  model?: string;
  connectors_count?: number;
  connector_type?: string;
}

export interface CreateTariffInput {
  cpo_id: number;
  name: string;
  base_rate_per_kwh: number;
  peak_rate_per_kwh: number;
  peak_start_hour: number;
  peak_end_hour: number;
  gst_percent: number;
  is_default?: boolean | number;
}

export interface CreateUserInput {
  id_tag: string;
  name: string;
  email?: string;
  phone?: string;
  wallet_balance?: number;
}

export const api = {
  health: () => request<{ status: string; timestamp?: string }>('/api/health'),

  getOverview: (cpoId?: number | null) =>
    request<OverviewResponse>(`/api/overview${buildQuery({ cpoId })}`),

  // Tenants (CPOs)
  getTenants: () => request<CpoTenant[]>('/api/tenants'),
  createTenant: (data: CreateTenantInput) =>
    request<CpoTenant>('/api/tenants', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Stations
  getStations: (cpoId?: number | null) =>
    request<StationWithDetails[]>(`/api/stations${buildQuery({ cpoId })}`),
  createStation: (data: CreateStationInput) =>
    request<StationWithDetails>('/api/stations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Chargers & Remote Control
  getChargers: (cpoId?: number | null) =>
    request<ChargerWithDetails[]>(`/api/chargers${buildQuery({ cpoId })}`),
  createCharger: (data: CreateChargerInput) =>
    request<ChargerWithDetails>('/api/chargers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  assignChargerTariff: (chargerId: number, tariffId: number | null) =>
    request<ChargerWithDetails>(`/api/chargers/${chargerId}/tariff`, {
      method: 'PATCH',
      body: JSON.stringify({ tariff_id: tariffId }),
    }),
  remoteStart: (
    chargePointId: string,
    payload: { connectorNumber?: number; evseId?: number; idTag: string },
  ) =>
    request<{ status: string; message?: string; response?: unknown }>(
      `/api/chargers/${encodeURIComponent(chargePointId)}/remote-start`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  remoteStop: (
    chargePointId: string,
    payload: { sessionId?: number; externalTxId?: string },
  ) =>
    request<{ status: string; message?: string; response?: unknown }>(
      `/api/chargers/${encodeURIComponent(chargePointId)}/remote-stop`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  triggerMeter: (chargePointId: string, connectorNumber?: number) =>
    request<{ status: string; message?: string; response?: unknown }>(
      `/api/chargers/${encodeURIComponent(chargePointId)}/trigger-meter`,
      {
        method: 'POST',
        body: JSON.stringify(connectorNumber !== undefined ? { connectorNumber } : {}),
      },
    ),
  setSampleInterval: (chargePointId: string, seconds: number) =>
    request<{ status: string; message?: string; response?: unknown }>(
      `/api/chargers/${encodeURIComponent(chargePointId)}/sample-interval`,
      {
        method: 'POST',
        body: JSON.stringify({ seconds }),
      },
    ),

  // Sessions & GST Invoices
  getSessions: (params?: { status?: SessionStatus; cpoId?: number | null }) =>
    request<ChargingSessionWithDetails[]>(
      `/api/sessions${buildQuery({ status: params?.status, cpoId: params?.cpoId })}`,
    ),
  getSessionInvoice: (sessionId: number) =>
    request<GstInvoice>(`/api/sessions/${sessionId}/invoice`),

  // Tariffs & OCPP 2.1 Push
  getTariffs: (cpoId?: number | null) =>
    request<TariffWithCpo[]>(`/api/tariffs${buildQuery({ cpoId })}`),
  createTariff: (data: CreateTariffInput) =>
    request<TariffWithCpo>('/api/tariffs', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateTariff: (id: number, data: Partial<CreateTariffInput>) =>
    request<TariffWithCpo>(`/api/tariffs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  pushTariff21: (tariffId: number) =>
    request<{ pushed: number; results: Array<{ chargePointId: string; status: string; error?: string }> }>(
      `/api/tariffs/${tariffId}/push-21`,
      { method: 'POST' },
    ),

  // EV Users & Wallets
  getUsers: () => request<EvUser[]>('/api/users'),
  createUser: (data: CreateUserInput) =>
    request<EvUser>('/api/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  topupUser: (userId: number, amount: number) =>
    request<EvUser>(`/api/users/${userId}/topup`, {
      method: 'POST',
      body: JSON.stringify({ amount }),
    }),
  updateUserStatus: (userId: number, isBlocked: boolean) =>
    request<EvUser>(`/api/users/${userId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_blocked: isBlocked }),
    }),

  // OCPP Logs Inspector
  getOcppLogs: (params?: {
    chargePointId?: string;
    ocppVersion?: string;
    direction?: string;
    action?: string;
    hideHeartbeat?: boolean;
    limit?: number;
  }) =>
    request<OcppLog[]>(
      `/api/ocpp-logs${buildQuery({
        chargePointId: params?.chargePointId,
        ocppVersion: params?.ocppVersion,
        direction: params?.direction,
        action: params?.action,
        hideHeartbeat: params?.hideHeartbeat ? 'true' : undefined,
        limit: params?.limit ?? 200,
      })}`,
    ),
};
