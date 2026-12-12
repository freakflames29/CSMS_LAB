import { db, initDatabase } from './database.js';
import {
  chargerRepo,
  cpoRepo,
  stationRepo,
  tariffRepo,
  userRepo,
} from './repositories.js';

export function seedDatabaseIfEmpty(): boolean {
  initDatabase();

  if (cpoRepo.count() > 0) {
    return false;
  }

  const runSeed = db.transaction(() => {
    // 1. CPO Tenants
    const wbsedcl = cpoRepo.create({
      name: 'WBSEDCL Direct',
      code: 'WBSEDCL',
      gstin: '19AAACW1234F1Z5',
      contact_email: 'ev-ops@wbsedcl.in',
      is_active: 1,
    });

    const kmrc = cpoRepo.create({
      name: 'Kolkata Metro EV CPO',
      code: 'KMRC',
      gstin: '19AAACK5678G1Z2',
      contact_email: 'charging@kmrc.in',
      is_active: 1,
    });

    // 2. Stations
    const saltLakeHub = stationRepo.create({
      cpo_id: wbsedcl.id,
      name: 'Salt Lake Sector V Hub',
      address: 'Block EP & GP, Sector V, Salt Lake',
      city: 'Kolkata',
      state: 'West Bengal',
      latitude: 22.5726,
      longitude: 88.4339,
    });

    const newTownStation = stationRepo.create({
      cpo_id: kmrc.id,
      name: 'New Town Eco Park Station',
      address: 'Major Arterial Road, Action Area II, New Town',
      city: 'Kolkata',
      state: 'West Bengal',
      latitude: 22.6003,
      longitude: 88.4675,
    });

    // 3. Tariffs
    const standardAcTariff = tariffRepo.create({
      cpo_id: wbsedcl.id,
      name: 'Standard AC Tariff',
      currency: 'INR',
      base_rate_per_kwh: 12,
      peak_rate_per_kwh: 12,
      peak_start_hour: 18,
      peak_end_hour: 22,
      gst_percent: 18,
      is_default: 1,
    });

    const dcFastTodTariff = tariffRepo.create({
      cpo_id: kmrc.id,
      name: 'DC Fast Time-of-Day Tariff',
      currency: 'INR',
      base_rate_per_kwh: 16,
      peak_rate_per_kwh: 22,
      peak_start_hour: 18,
      peak_end_hour: 22,
      gst_percent: 18,
      is_default: 1,
    });

    // 4. Chargers & Connectors
    chargerRepo.createWithConnectors({
      charge_point_id: 'WB-CP-101',
      station_id: saltLakeHub.id,
      cpo_id: wbsedcl.id,
      tariff_id: standardAcTariff.id,
      ocpp_version: '1.6',
      charger_type: 'AC',
      max_power_kw: 22,
      vendor: 'ABB',
      model: 'Terra AC W22',
      serial_number: 'ABB-WB-101-001',
      firmware_version: '1.6.4',
      connectors: [
        { evse_id: 1, connector_number: 1, connector_type: 'Type2', max_power_kw: 22 },
        { evse_id: 1, connector_number: 2, connector_type: 'Type2', max_power_kw: 22 },
      ],
    });

    chargerRepo.createWithConnectors({
      charge_point_id: 'WB-CP-201',
      station_id: newTownStation.id,
      cpo_id: kmrc.id,
      tariff_id: dcFastTodTariff.id,
      ocpp_version: '2.0.1',
      charger_type: 'DC_FAST',
      max_power_kw: 60,
      vendor: 'Delta',
      model: 'UFC 60 DC Fast',
      serial_number: 'DLT-WB-201-001',
      firmware_version: '2.0.1-r3',
      connectors: [
        { evse_id: 1, connector_number: 1, connector_type: 'CCS2', max_power_kw: 60 },
        { evse_id: 2, connector_number: 1, connector_type: 'CHAdeMO', max_power_kw: 50 },
      ],
    });

    chargerRepo.createWithConnectors({
      charge_point_id: 'WB-CP-210',
      station_id: newTownStation.id,
      cpo_id: kmrc.id,
      tariff_id: dcFastTodTariff.id,
      ocpp_version: '2.1',
      charger_type: 'DC_FAST',
      max_power_kw: 120,
      vendor: 'Exicom',
      model: 'Harmony Direct 120',
      serial_number: 'EXC-WB-210-001',
      firmware_version: '2.1.0',
      connectors: [
        { evse_id: 1, connector_number: 1, connector_type: 'CCS2', max_power_kw: 120 },
        { evse_id: 2, connector_number: 1, connector_type: 'CCS2', max_power_kw: 120 },
      ],
    });

    // 5. EV Users
    userRepo.create({
      id_tag: 'USER_001',
      name: 'Arjun Chatterjee',
      email: 'arjun.chatterjee@example.in',
      phone: '+91-9830011223',
      wallet_balance: 1500,
      is_blocked: 0,
    });

    userRepo.create({
      id_tag: 'RFID_101',
      name: 'Priya Sen',
      email: 'priya.sen@example.in',
      phone: '+91-9830044556',
      wallet_balance: 800,
      is_blocked: 0,
    });

    userRepo.create({
      id_tag: 'BLOCKED_99',
      name: 'Suspended Account',
      email: 'blocked.user@example.in',
      phone: '+91-9830099999',
      wallet_balance: 0,
      is_blocked: 1,
    });
  });

  runSeed();
  return true;
}
