import { EventEmitter } from 'node:events';
import type { SseEventMap, SseEventName } from '../types.js';

export const SSE_EVENT_NAMES: readonly SseEventName[] = [
  'charger_status',
  'connector_status',
  'session_started',
  'session_updated',
  'session_ended',
  'ocpp_log',
] as const;

class TypedEventBus {
  private emitter = new EventEmitter();

  constructor() {
    // Allow many concurrent SSE clients without MaxListeners warnings
    this.emitter.setMaxListeners(100);
  }

  emitEvent<K extends SseEventName>(event: K, payload: SseEventMap[K]): void {
    this.emitter.emit(event, payload);
  }

  onEvent<K extends SseEventName>(
    event: K,
    listener: (payload: SseEventMap[K]) => void
  ): () => void {
    this.emitter.on(event, listener);
    return () => {
      this.emitter.off(event, listener);
    };
  }

  subscribeAll(
    listener: <K extends SseEventName>(event: K, payload: SseEventMap[K]) => void
  ): () => void {
    const unsubscribers = SSE_EVENT_NAMES.map((eventName) =>
      this.onEvent(eventName, (payload) => listener(eventName, payload))
    );
    return () => {
      for (const unsub of unsubscribers) {
        unsub();
      }
    };
  }
}

export const eventBus = new TypedEventBus();
