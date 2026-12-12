import { initDatabase } from './database.js';

/**
 * Intentionally seeds no mock CPOs, stations, chargers, tariffs, or EV users.
 * All chargers and live topology arrive dynamically from OCPP WebSocket connections
 * (or can be created manually in the Admin Panel).
 */
export function seedDatabaseIfEmpty(): boolean {
  initDatabase();
  return false;
}
