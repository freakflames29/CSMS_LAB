import { db } from '../db/database.js';
import {
  chargerRepo,
  cpoRepo,
  sessionRepo,
  stationRepo,
  tariffRepo,
  userRepo,
} from '../db/repositories.js';
import type {
  ChargingSession,
  ChargingSessionWithDetails,
  EvUser,
  FinalizeSessionResult,
  GstInvoice,
  LowWalletCheckResult,
  Tariff,
} from '../types.js';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

export function getIstHour(date: Date = new Date()): number {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    hour12: false,
  }).format(date);
  return Number(hourStr) % 24;
}

export function isPeakHour(tariff: Pick<Tariff, 'peak_start_hour' | 'peak_end_hour'>, date: Date = new Date()): boolean {
  const start = tariff.peak_start_hour;
  const end = tariff.peak_end_hour;
  if (start === end) return false;
  const hour = getIstHour(date);
  if (start < end) {
    return hour >= start && hour < end;
  }
  return hour >= start || hour < end;
}

export function getApplicableRate(
  tariff: Pick<Tariff, 'base_rate_per_kwh' | 'peak_rate_per_kwh' | 'peak_start_hour' | 'peak_end_hour'>,
  date: Date = new Date()
): { ratePerKwh: number; isPeak: boolean } {
  const isPeak = isPeakHour(tariff, date);
  return {
    ratePerKwh: isPeak ? tariff.peak_rate_per_kwh : tariff.base_rate_per_kwh,
    isPeak,
  };
}

function resolveSessionTariff(session: ChargingSession): Tariff {
  if (session.tariff_id !== null) {
    const t = tariffRepo.getById(session.tariff_id);
    if (t) return t;
  }
  const charger = chargerRepo.getById(session.charger_id);
  if (charger?.tariff_id) {
    const t = tariffRepo.getById(charger.tariff_id);
    if (t) return t;
  }
  const cpoDefault = tariffRepo.getDefaultForCpo(session.cpo_id);
  if (cpoDefault) return cpoDefault;

  return {
    id: 0,
    cpo_id: session.cpo_id,
    name: 'Fallback Standard Tariff',
    currency: 'INR',
    base_rate_per_kwh: 12,
    peak_rate_per_kwh: 12,
    peak_start_hour: 18,
    peak_end_hour: 22,
    gst_percent: 18,
    is_default: 1,
    created_at: new Date().toISOString(),
  };
}

export function generateInvoiceNumber(sessionId: number): string {
  const year = new Date().getFullYear();
  return `INV-WB-${year}-${String(sessionId).padStart(4, '0')}`;
}

export function processMeterUpdate(input: {
  sessionId: number;
  currentMeterKwh: number;
  powerKw?: number;
  socPercent?: number | null;
  voltageV?: number | null;
  currentA?: number | null;
  timestamp?: Date;
}): ChargingSessionWithDetails | undefined {
  const tx = db.transaction(() => {
    const session = sessionRepo.getRawById(input.sessionId);
    if (!session || session.status !== 'ACTIVE') {
      return undefined;
    }

    const tariff = resolveSessionTariff(session);
    const effectiveMeterKwh = Math.max(session.last_meter_kwh, input.currentMeterKwh);
    const deltaKwh = Math.max(0, effectiveMeterKwh - session.last_meter_kwh);
    const { ratePerKwh, isPeak } = getApplicableRate(tariff, input.timestamp ?? new Date());

    const deltaEnergyCost = deltaKwh * ratePerKwh;
    const newEnergyKwh = round4(session.energy_kwh + deltaKwh);
    const newEnergyCost = round2(session.energy_cost + deltaEnergyCost);
    const newGstAmount = round2(newEnergyCost * (tariff.gst_percent / 100));
    const newTotalCost = round2(newEnergyCost + newGstAmount);
    const meterIso = (input.timestamp ?? new Date()).toISOString();

    return sessionRepo.updateMeterAndBilling(session.id, {
      last_meter_kwh: round4(effectiveMeterKwh),
      energy_kwh: newEnergyKwh,
      power_kw: input.powerKw !== undefined ? round2(Math.max(0, input.powerKw)) : session.power_kw,
      soc_percent: input.socPercent !== undefined ? input.socPercent : session.soc_percent,
      voltage_v: input.voltageV !== undefined ? (input.voltageV === null ? null : round2(input.voltageV)) : session.voltage_v,
      current_a: input.currentA !== undefined ? (input.currentA === null ? null : round2(input.currentA)) : session.current_a,
      last_meter_at: meterIso,
      energy_cost: newEnergyCost,
      gst_amount: newGstAmount,
      total_cost: newTotalCost,
      applied_rate_per_kwh: ratePerKwh,
      is_peak_applied: isPeak ? 1 : 0,
      updated_at: meterIso,
    });
  });

  return tx();
}

export interface FinalizeSessionDetailedResult extends FinalizeSessionResult {
  sessionDetails: ChargingSessionWithDetails;
}

export function finalizeSessionTransaction(input: {
  sessionId: number;
  finalMeterKwh?: number;
  stopReason?: string | null;
  endedAt?: Date;
}): FinalizeSessionDetailedResult | undefined {
  const tx = db.transaction(() => {
    const session = sessionRepo.getRawById(input.sessionId);
    if (!session) return undefined;

    if (session.status === 'COMPLETED') {
      const existingUser = session.ev_user_id ? userRepo.getById(session.ev_user_id) ?? null : null;
      const details = sessionRepo.getById(session.id)!;
      return {
        session,
        sessionDetails: details,
        user: existingUser,
        invoiceNumber: session.invoice_number ?? generateInvoiceNumber(session.id),
        alreadyFinalized: true,
      };
    }

    const tariff = resolveSessionTariff(session);
    const endedAtDate = input.endedAt ?? new Date();
    const { ratePerKwh, isPeak } = getApplicableRate(tariff, endedAtDate);

    let lastMeterKwh = session.last_meter_kwh;
    let energyKwh = session.energy_kwh;
    let energyCost = session.energy_cost;
    let appliedRate = session.applied_rate_per_kwh || ratePerKwh;
    let isPeakApplied = session.is_peak_applied;

    if (input.finalMeterKwh !== undefined && input.finalMeterKwh > session.last_meter_kwh) {
      const deltaKwh = input.finalMeterKwh - session.last_meter_kwh;
      lastMeterKwh = round4(input.finalMeterKwh);
      energyKwh = round4(session.energy_kwh + deltaKwh);
      energyCost = round2(session.energy_cost + deltaKwh * ratePerKwh);
      appliedRate = ratePerKwh;
      isPeakApplied = isPeak ? 1 : 0;
    }

    const gstAmount = round2(energyCost * (tariff.gst_percent / 100));
    const totalCost = round2(energyCost + gstAmount);
    const invoiceNumber = session.invoice_number ?? generateInvoiceNumber(session.id);

    const updatedDetails = sessionRepo.markCompleted(session.id, {
      last_meter_kwh: lastMeterKwh,
      energy_kwh: energyKwh,
      energy_cost: energyCost,
      gst_amount: gstAmount,
      total_cost: totalCost,
      applied_rate_per_kwh: appliedRate,
      is_peak_applied: isPeakApplied,
      invoice_number: invoiceNumber,
      stop_reason: input.stopReason ?? 'Local',
      ended_at: endedAtDate.toISOString(),
    })!;

    let updatedUser: EvUser | null = null;
    if (session.ev_user_id !== null) {
      if (totalCost > 0) {
        updatedUser = userRepo.deductBalance(session.ev_user_id, totalCost) ?? null;
      } else {
        updatedUser = userRepo.getById(session.ev_user_id) ?? null;
      }
    }

    const updatedRaw = sessionRepo.getRawById(session.id)!;
    return {
      session: updatedRaw,
      sessionDetails: updatedDetails,
      user: updatedUser,
      invoiceNumber,
      alreadyFinalized: false,
    };
  });

  return tx();
}

export function checkLowWalletBalance(sessionId: number): LowWalletCheckResult {
  const session = sessionRepo.getRawById(sessionId);
  if (!session) {
    return {
      isLow: false,
      walletBalance: 0,
      totalCost: 0,
      userId: null,
      idTag: '',
    };
  }

  const user =
    session.ev_user_id !== null
      ? userRepo.getById(session.ev_user_id)
      : userRepo.getByIdTag(session.id_tag);

  if (!user) {
    return {
      isLow: false,
      walletBalance: 0,
      totalCost: session.total_cost,
      userId: null,
      idTag: session.id_tag,
    };
  }

  return {
    isLow: user.wallet_balance < session.total_cost,
    walletBalance: user.wallet_balance,
    totalCost: session.total_cost,
    userId: user.id,
    idTag: session.id_tag,
  };
}

export function buildGstInvoice(sessionId: number): GstInvoice | undefined {
  const session = sessionRepo.getById(sessionId);
  if (!session) return undefined;

  const cpo = cpoRepo.getById(session.cpo_id);
  const station = stationRepo.getById(session.station_id);
  const user =
    session.ev_user_id !== null
      ? userRepo.getById(session.ev_user_id)
      : userRepo.getByIdTag(session.id_tag);
  const tariff = session.tariff_id !== null ? tariffRepo.getById(session.tariff_id) : undefined;

  const gstPercent = tariff?.gst_percent ?? session.gst_percent ?? 18;
  const cgstPercent = round2(gstPercent / 2);
  const sgstPercent = round2(gstPercent / 2);
  const cgstAmount = round2(session.gst_amount / 2);
  const sgstAmount = round2(session.gst_amount - cgstAmount);

  return {
    invoice_number: session.invoice_number ?? generateInvoiceNumber(session.id),
    session_id: session.id,
    external_tx_id: session.external_tx_id,
    issued_at: session.ended_at ?? session.updated_at,
    cpo_name: cpo?.name ?? session.cpo_name,
    cpo_code: cpo?.code ?? '',
    cpo_gstin: cpo?.gstin ?? session.cpo_gstin,
    cpo_email: cpo?.contact_email ?? '',
    station_name: station?.name ?? session.station_name,
    station_address: station ? `${station.address}, ${station.city}, ${station.state}` : '',
    charge_point_id: session.charge_point_id,
    charger_type: session.charger_type,
    ocpp_version: session.ocpp_version,
    user_name: user?.name ?? session.user_name ?? 'Guest EV Driver',
    id_tag: session.id_tag,
    user_email: user?.email ?? '',
    tariff_name: tariff?.name ?? session.tariff_name ?? 'Standard Tariff',
    base_rate_per_kwh: tariff?.base_rate_per_kwh ?? session.base_rate_per_kwh ?? session.applied_rate_per_kwh,
    peak_rate_per_kwh: tariff?.peak_rate_per_kwh ?? session.peak_rate_per_kwh ?? session.applied_rate_per_kwh,
    applied_rate_per_kwh: session.applied_rate_per_kwh,
    is_peak_applied: session.is_peak_applied === 1,
    energy_kwh: session.energy_kwh,
    energy_charges: session.energy_cost,
    gst_percent: gstPercent,
    cgst_percent: cgstPercent,
    cgst_amount: cgstAmount,
    sgst_percent: sgstPercent,
    sgst_amount: sgstAmount,
    total_gst: session.gst_amount,
    total_paid: session.total_cost,
    currency: tariff?.currency ?? 'INR',
    started_at: session.started_at,
    ended_at: session.ended_at,
    stop_reason: session.stop_reason,
  };
}
