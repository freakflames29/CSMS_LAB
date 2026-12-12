import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { SseEventMap, SseEventName } from '@/types';

const SSE_EVENTS: SseEventName[] = [
  'charger_status',
  'connector_status',
  'session_started',
  'session_updated',
  'session_ended',
  'ocpp_log',
];

type Listener<K extends SseEventName = SseEventName> = (
  payload: SseEventMap[K],
  eventName: K,
) => void;

export interface SseConnectionState {
  connected: boolean;
  reconnecting: boolean;
  lastEventAt: string | null;
  errorCount: number;
}

interface SseContextValue extends SseConnectionState {
  subscribe: <K extends SseEventName>(
    events: K | K[],
    handler: Listener<K>,
  ) => () => void;
}

const SseContext = createContext<SseContextValue | null>(null);

export function SseProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<SseConnectionState>({
    connected: false,
    reconnecting: false,
    lastEventAt: null,
    errorCount: 0,
  });

  const listenersRef = useRef<Map<SseEventName, Set<Listener<SseEventName>>>>(new Map());

  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;
    let retryDelayMs = 1500;

    const connect = () => {
      if (disposed) return;
      es = new EventSource('/api/events');

      es.onopen = () => {
        if (disposed) return;
        retryDelayMs = 1500;
        setState((prev) => ({
          ...prev,
          connected: true,
          reconnecting: false,
          errorCount: 0,
        }));
      };

      es.onerror = () => {
        if (disposed) return;
        es?.close();
        es = null;
        setState((prev) => ({
          connected: false,
          reconnecting: true,
          lastEventAt: prev.lastEventAt,
          errorCount: prev.errorCount + 1,
        }));
        const delay = retryDelayMs;
        retryDelayMs = Math.min(retryDelayMs * 1.5, 10000);
        reconnectTimer = window.setTimeout(connect, delay);
      };

      for (const eventName of SSE_EVENTS) {
        es.addEventListener(eventName, (rawEvent) => {
          if (disposed) return;
          try {
            const parsed = JSON.parse((rawEvent as MessageEvent<string>).data);
            setState((prev) => ({
              ...prev,
              lastEventAt: new Date().toISOString(),
            }));
            const set = listenersRef.current.get(eventName);
            if (set) {
              for (const fn of set) {
                fn(parsed, eventName);
              }
            }
          } catch {
            // Ignore malformed JSON frames
          }
        });
      }
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      es?.close();
    };
  }, []);

  const subscribe = useRef<SseContextValue['subscribe']>((events, handler) => {
    const list = Array.isArray(events) ? events : [events];
    for (const ev of list) {
      let set = listenersRef.current.get(ev);
      if (!set) {
        set = new Set();
        listenersRef.current.set(ev, set);
      }
      set.add(handler as Listener<SseEventName>);
    }
    return () => {
      for (const ev of list) {
        listenersRef.current.get(ev)?.delete(handler as Listener<SseEventName>);
      }
    };
  }).current;

  return React.createElement(
    SseContext.Provider,
    { value: { ...state, subscribe } },
    children,
  );
}

export function useSseStatus(): SseConnectionState {
  const ctx = useContext(SseContext);
  if (!ctx) {
    return { connected: false, reconnecting: false, lastEventAt: null, errorCount: 0 };
  }
  return {
    connected: ctx.connected,
    reconnecting: ctx.reconnecting,
    lastEventAt: ctx.lastEventAt,
    errorCount: ctx.errorCount,
  };
}

export function useSseEvent<K extends SseEventName>(
  events: K | K[],
  handler: Listener<K>,
): void {
  const ctx = useContext(SseContext);
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  const key = Array.isArray(events) ? events.join(',') : events;

  useEffect(() => {
    if (!ctx) return;
    const list = (key.split(',') as K[]).filter(Boolean);
    return ctx.subscribe(list, (payload, name) => {
      handlerRef.current(payload as SseEventMap[K], name as K);
    });
  }, [ctx, key]);
}
