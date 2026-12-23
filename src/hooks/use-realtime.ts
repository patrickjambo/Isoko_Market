'use client';

import { useEffect, useRef } from 'react';
import type { RealtimeEvent } from '@/lib/realtime';
import { subscribeRealtime } from '@/lib/realtime-client';

/**
 * Subscribe to the single shared tab-level `/api/realtime` SSE stream.
 */
export function useRealtime(
  onEvent: (event: RealtimeEvent) => void,
  enabled = true
): void {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    return subscribeRealtime((event) => {
      handlerRef.current(event);
    });
  }, [enabled]);
}
