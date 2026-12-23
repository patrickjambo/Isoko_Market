'use client';

import * as React from 'react';
import { useRouter } from '@/i18n/routing';
import type { FeatureFlags } from '@/lib/feature-flags';
import type { RealtimeEvent } from '@/lib/realtime';
import { subscribeRealtime } from '@/lib/realtime-client';

const DEFAULT_FLAGS: FeatureFlags = {
  jobsEnabled: false,
  hiringEnabled: false,
  cvBuilderEnabled: false,
};

const FeatureFlagsContext = React.createContext<FeatureFlags>(DEFAULT_FLAGS);

const BROADCAST_CHANNEL_NAME = 'zenova:feature-flags';
const WINDOW_EVENT_NAME = 'zenova:feature-flags-updated';

/**
 * Dispatch an immediate feature flag change across all browser tabs and in-memory listeners.
 * Used by admin forms so UI updates in <1ms without waiting for network round-trips.
 */
export function broadcastFeatureFlagChange(flags: FeatureFlags): void {
  if (typeof window === 'undefined') return;

  // 1. Cross-tab sync via BroadcastChannel
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.postMessage({ flags });
      channel.close();
    }
  } catch {
    /* BroadcastChannel unsupported or blocked */
  }

  // 2. Same-window custom event
  try {
    window.dispatchEvent(new CustomEvent(WINDOW_EVENT_NAME, { detail: flags }));
  } catch {
    /* ignore */
  }
}

export function FeatureFlagsProvider({
  initialFlags,
  realtimeEnabled = false,
  children,
}: {
  initialFlags?: FeatureFlags;
  realtimeEnabled?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [flags, setFlags] = React.useState<FeatureFlags>(initialFlags ?? DEFAULT_FLAGS);
  const flagsRef = React.useRef<FeatureFlags>(flags);
  flagsRef.current = flags;

  const refreshTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced server component refresh so Server Components (like home page,
  // profile page) update seamlessly without stuttering or full page reloads.
  const triggerServerRefresh = React.useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      router.refresh();
    }, 250);
  }, [router]);

  // Handle incoming flag updates from any source (SSE, BroadcastChannel, window event)
  const applyFlags = React.useCallback(
    (nextFlags: FeatureFlags) => {
      const prev = flagsRef.current;
      const changed =
        prev.jobsEnabled !== nextFlags.jobsEnabled ||
        prev.hiringEnabled !== nextFlags.hiringEnabled ||
        prev.cvBuilderEnabled !== nextFlags.cvBuilderEnabled;

      if (changed) {
        setFlags(nextFlags);
        triggerServerRefresh();
      }
    },
    [triggerServerRefresh]
  );

  // Sync when initialFlags prop changes from server re-render
  React.useEffect(() => {
    if (initialFlags) {
      applyFlags(initialFlags);
    }
  }, [initialFlags, applyFlags]);

  // 1. Cross-tab sync via BroadcastChannel
  React.useEffect(() => {
    if (typeof window === 'undefined' || !('BroadcastChannel' in window)) return;
    try {
      const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<{ flags?: FeatureFlags }>) => {
        if (event.data?.flags) {
          applyFlags(event.data.flags);
        }
      };
      return () => channel.close();
    } catch {
      return;
    }
  }, [applyFlags]);

  // 2. Local window event listener
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleCustomEvent = (e: Event) => {
      const detail = (e as CustomEvent<FeatureFlags>).detail;
      if (detail) {
        applyFlags(detail);
      }
    };
    window.addEventListener(WINDOW_EVENT_NAME, handleCustomEvent);
    return () => window.removeEventListener(WINDOW_EVENT_NAME, handleCustomEvent);
  }, [applyFlags]);

  // 3. Shared SSE stream listener (/api/realtime) — only connected for authenticated users
  //    so anonymous visitors never hold open serverless SSE connections.
  React.useEffect(() => {
    if (typeof window === 'undefined' || !realtimeEnabled) return;
    return subscribeRealtime((parsed: RealtimeEvent) => {
      if (parsed.type === 'feature_flags_updated' && parsed.flags) {
        applyFlags(parsed.flags);
      }
    });
  }, [applyFlags, realtimeEnabled]);

  // 4. Tab visibility / focus sync fallback (throttled to avoid request bursts)
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    let lastSyncAt = Date.now();

    const syncOnFocus = async () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastSyncAt < 30_000) return;
      lastSyncAt = Date.now();
      try {
        const res = await fetch('/api/feature-flags');
        if (res.ok) {
          const json = await res.json();
          if (json?.data) {
            applyFlags(json.data);
          }
        }
      } catch {
        /* ignore network errors on resume */
      }
    };

    document.addEventListener('visibilitychange', syncOnFocus);
    window.addEventListener('focus', syncOnFocus);
    return () => {
      document.removeEventListener('visibilitychange', syncOnFocus);
      window.removeEventListener('focus', syncOnFocus);
    };
  }, [applyFlags]);

  return (
    <FeatureFlagsContext.Provider value={flags}>
      {children}
    </FeatureFlagsContext.Provider>
  );
}

/**
 * Access the reactive, real-time feature flags state anywhere in client components.
 * Updates seamlessly when admin toggles any flag without requiring page refresh.
 */
export function useFeatureFlags(): FeatureFlags {
  return React.useContext(FeatureFlagsContext);
}
