import { chargerRepo } from '../../db/repositories.js';
import type { OcppVersion, Tariff } from '../../types.js';
import { connectionRegistry } from '../registry.js';
import type { AdapterContext } from '../types.js';
import { emitChargerStatus, registerAdapter } from './base.js';
import { Ocpp201Adapter } from './ocpp201.js';

function formatHour(hour: number): string {
  const clamped = Math.max(0, Math.min(23, Math.floor(hour)));
  return `${String(clamped).padStart(2, '0')}:00:00`;
}

export class Ocpp21Adapter extends Ocpp201Adapter {
  public override readonly version: OcppVersion = '2.1';

  /**
   * Handles OCPP 2.1 unconfirmed SEND `[6, messageId, action, payload]` frames.
   * Per OCPP 2.1 specification, SEND messages never receive a CALLRESULT or CALLERROR.
   */
  async handleSend(
    ctx: AdapterContext,
    action: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    const updated = chargerRepo.updateHeartbeat(ctx.chargePointId);
    if (updated) {
      emitChargerStatus(updated);
    }

    if (action === 'NotifyPeriodicEventStream') {
      const streamId = payload.id;
      const pendingMessages = payload.pendingMessages;
      console.info(
        `[OCPP 2.1] Received SEND NotifyPeriodicEventStream from ${ctx.chargePointId} (stream=${String(
          streamId ?? '-'
        )}, pending=${String(pendingMessages ?? 0)})`
      );
      return;
    }

    console.info(
      `[OCPP 2.1] Received SEND ${action} from ${ctx.chargePointId}`
    );
  }

  async sendSetDefaultTariff(
    chargePointId: string,
    tariff: Tariff
  ): Promise<Record<string, unknown>> {
    const prices: Array<Record<string, unknown>> = [
      {
        priceKwh: tariff.base_rate_per_kwh,
      },
    ];

    if (tariff.peak_rate_per_kwh !== tariff.base_rate_per_kwh) {
      prices.push({
        priceKwh: tariff.peak_rate_per_kwh,
        conditions: {
          startTimeOfDay: formatHour(tariff.peak_start_hour),
          endTimeOfDay: formatHour(tariff.peak_end_hour),
        },
      });
    }

    return connectionRegistry.sendCall(chargePointId, 'SetDefaultTariff', {
      evseId: 0,
      tariff: {
        tariffId: String(tariff.id),
        currency: tariff.currency || 'INR',
        description: [
          {
            language: 'en',
            content: tariff.name,
          },
        ],
        energy: {
          prices,
          taxRates: [
            {
              type: 'GST',
              stack: 0,
              tax: tariff.gst_percent,
            },
          ],
        },
      },
    });
  }
}

export const ocpp21Adapter = new Ocpp21Adapter();
registerAdapter(ocpp21Adapter);
