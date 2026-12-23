'use client';

import { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useRealtime } from '@/hooks/use-realtime';

type LiveNotifPayload = {
  id?: string;
  type: string;
  title: string;
  body?: string | null;
  href?: string | null;
  createdAt?: string;
};

/** Play a subtle two-tone alert chime using Web Audio when a tab receives a live notification. */
function playGentleChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
    setTimeout(() => void ctx.close().catch(() => {}), 400);
  } catch {
    /* autoplay blocked until first user interaction — safely ignored */
  }
}

function updateAppBadge(count: number) {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (n: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  if (count > 0 && typeof nav.setAppBadge === 'function') {
    void nav.setAppBadge(count).catch(() => {});
  } else if (count === 0 && typeof nav.clearAppBadge === 'function') {
    void nav.clearAppBadge().catch(() => {});
  }
}

/**
 * Live unread badge & cross-device alert relay:
 *  1. SSE (useRealtime) delivers immediately when publisher & viewer share an instance.
 *  2. Service Worker postMessage relays incoming Web Push payloads into any open tab.
 *  3. Cross-instance polling (/api/notifications/unread) runs every 5s while visible
 *     (and 30s while backgrounded + immediately on window focus), ensuring laptops
 *     and smartphones never miss updates across serverless instances.
 */
export function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const t = useTranslations('nav');
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [unread, setUnread] = useState(initialUnread);
  const unreadRef = useRef(initialUnread);
  unreadRef.current = unread;
  const lastNotifKeyRef = useRef<string | null>(null);

  const surfaceNotification = (notif: LiveNotifPayload, incrementCount: boolean) => {
    const key = notif.id ?? `${notif.title}:${notif.body ?? ''}`;
    const isNew = key !== lastNotifKeyRef.current;
    if (isNew) {
      lastNotifKeyRef.current = key;
      const preview = notif.body ? `${notif.title}: ${notif.body}` : notif.title;
      toastRef.current(preview, 'info');
      playGentleChime();
      window.dispatchEvent(new CustomEvent('zenova:notification', { detail: notif }));
    }
    if (incrementCount && isNew) {
      setUnread((n) => {
        const next = n + 1;
        updateAppBadge(next);
        return next;
      });
    }
  };

  useRealtime((event) => {
    if (event.type === 'notification') {
      surfaceNotification(event.notification, true);
    }
  });

  // Listen to live push relays from public/sw.js (delivers instantly to open tabs across instances)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'ZENOVA_PUSH_RECEIVED' && event.data.payload) {
        const p = event.data.payload as {
          title?: string;
          body?: string;
          url?: string;
          type?: string;
          tag?: string;
          unreadCount?: number;
        };
        surfaceNotification(
          {
            id: p.tag,
            type: p.type ?? 'SYSTEM',
            title: p.title ?? 'Zenova',
            body: p.body ?? null,
            href: p.url ?? null,
          },
          typeof p.unreadCount !== 'number'
        );
        if (typeof p.unreadCount === 'number') {
          setUnread(p.unreadCount);
          updateAppBadge(p.unreadCount);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    updateAppBadge(initialUnread);
    let id: ReturnType<typeof setInterval> | null = null;
    let channel: BroadcastChannel | null = null;
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel('zenova_notif_sync');
        channel.onmessage = (ev) => {
          if (typeof ev.data?.unread === 'number') {
            setUnread(ev.data.unread);
            updateAppBadge(ev.data.unread);
          }
          if (ev.data?.latest) {
            surfaceNotification(ev.data.latest as LiveNotifPayload, false);
          }
        };
      }
    } catch {
      /* ignore BroadcastChannel errors on restricted browsers */
    }

    const tick = async () => {
      // Only poll from visible tabs; background/minimized tabs rely on Web Push
      // and reconcile immediately the moment the user switches back.
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/api/notifications/unread', { cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json();
        const next = Number(json?.data?.unread ?? 0);
        const latest = json?.data?.latest as LiveNotifPayload | null | undefined;

        if (next > unreadRef.current) {
          if (latest) {
            surfaceNotification(latest, false);
          } else {
            toastRef.current(t('notifications'), 'info');
            playGentleChime();
            window.dispatchEvent(new CustomEvent('zenova:notification', { detail: null }));
          }
        }
        setUnread(next);
        updateAppBadge(next);
        channel?.postMessage({
          unread: next,
          ...(next > unreadRef.current && latest ? { latest } : {}),
        });
      } catch {
        /* transient — try again next tick */
      }
    };

    const start = () => {
      if (id == null && document.visibilityState === 'visible') {
        id = setInterval(tick, 12000);
      }
    };
    const stop = () => {
      if (id != null) {
        clearInterval(id);
        id = null;
      }
    };

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void tick();
        start();
      } else {
        stop();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
    start();

    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      channel?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Button variant="ghost" size="icon" asChild aria-label={t('notifications')}>
      <Link
        href="/notifications"
        className="relative"
        onClick={() => {
          setUnread(0);
          updateAppBadge(0);
        }}
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-foreground">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Link>
    </Button>
  );
}
