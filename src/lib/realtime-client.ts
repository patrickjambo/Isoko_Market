'use client';

import type { RealtimeEvent } from '@/lib/realtime';

type Listener = (event: RealtimeEvent) => void;

const listeners = new Set<Listener>();
let source: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;

function cleanupConnection() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (source) {
    source.close();
    source = null;
  }
}

function connectNow() {
  if (typeof window === 'undefined' || source || listeners.size === 0) return;
  if (document.visibilityState === 'hidden') return;

  source = new EventSource('/api/realtime');
  source.onmessage = (e) => {
    if (!e.data) return;
    try {
      const parsed = JSON.parse(e.data) as RealtimeEvent;
      for (const fn of listeners) {
        try {
          fn(parsed);
        } catch {
          /* isolate individual subscriber errors */
        }
      }
    } catch {
      /* ignore ping comments or non-JSON frames */
    }
  };
  source.onerror = () => {
    if (source?.readyState === EventSource.CLOSED) {
      source = null;
      if (listeners.size > 0 && document.visibilityState === 'visible') {
        reconnectTimer = setTimeout(connectNow, 5000);
      }
    }
  };
}

function ensureLifecycleListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // Pause idle background-tab SSE connections to avoid exhausting browser HTTP
  // sockets or serverless slots when users leave tabs open in the background.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      cleanupConnection();
    } else if (listeners.size > 0) {
      connectNow();
    }
  });

  window.addEventListener('pagehide', cleanupConnection);
}

/**
 * Subscribe to the single shared `/api/realtime` SSE stream for this browser tab.
 * Eliminates duplicate per-component EventSource connections and closes cleanly
 * when the tab is hidden or all subscribers unmount.
 */
export function subscribeRealtime(listener: Listener): () => void {
  listeners.add(listener);

  if (typeof window !== 'undefined') {
    ensureLifecycleListeners();
    if (document.readyState === 'complete') {
      connectNow();
    } else {
      window.addEventListener('load', connectNow, { once: true });
    }
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      cleanupConnection();
    }
  };
}
