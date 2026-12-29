import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function registerVesoServiceWorker(): void {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => undefined))
      .catch(() => undefined);
  }
}

let activeManifestBlobUrl: string | null = null;

function toAbsoluteAssetUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('blob:') || /^https?:\/\//i.test(url)) {
    return url;
  }
  if (typeof window === 'undefined') return url;
  return new URL(url.startsWith('/') ? url : `/${url}`, window.location.origin).toString();
}

export interface CachedMediaConfig {
  splashImageUrl?: string;
  appIconUrl?: string;
  collaboratorAppIconUrl?: string;
  heroBannerImageUrl?: string;
  giftCardImageUrl?: string;
}

const CACHED_MEDIA_KEY = 'veso_cached_media_v1';

export function readCachedMediaConfig(): CachedMediaConfig {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CACHED_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CachedMediaConfig;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCachedMediaConfig(partial: CachedMediaConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = readCachedMediaConfig();
    const next: CachedMediaConfig = { ...prev };
    (Object.keys(partial) as Array<keyof CachedMediaConfig>).forEach((k) => {
      if (typeof partial[k] === 'string' && partial[k]!.length > 0) {
        next[k] = partial[k];
      } else if (partial[k] === '') {
        delete next[k];
      }
    });
    window.localStorage.setItem(CACHED_MEDIA_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors silently
  }
}

export function applyDynamicManifest(
  isScannerMode: boolean,
  appIconUrl?: string,
  collaboratorIconUrl?: string
): void {
  if (typeof document === 'undefined') return;
  const effectiveIcon = isScannerMode
    ? collaboratorIconUrl || appIconUrl || '/pwa-192x192.png'
    : appIconUrl || '/pwa-192x192.png';

  const isSvg = /^data:image\/svg|\.svg(\?|$)/i.test(effectiveIcon);
  const favicon = document.getElementById('veso-favicon') as HTMLLinkElement | null;
  const apple = document.getElementById('veso-apple-icon') as HTMLLinkElement | null;
  if (favicon) favicon.href = effectiveIcon;
  // iOS Safari no admite SVG en apple-touch-icon; siempre mantener un PNG/JPEG válido
  if (apple) {
    apple.href = isSvg
      ? '/apple-touch-icon.png'
      : effectiveIcon === '/pwa-192x192.png'
        ? '/apple-touch-icon.png'
        : effectiveIcon;
  }

  const appTitle = isScannerMode ? 'VESO QR' : 'VESO Integral';
  let appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]') as HTMLMetaElement | null;
  if (!appleTitle) {
    appleTitle = document.createElement('meta');
    appleTitle.name = 'apple-mobile-web-app-title';
    document.head.appendChild(appleTitle);
  }
  appleTitle.content = appTitle;

  const themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
  if (themeMeta) {
    themeMeta.content = isScannerMode ? '#1d1822' : '#412a56';
  }
  document.title = isScannerMode ? 'VESO Colaborador · Escáner QR' : 'VESO Integral';

  const manifestEl = document.getElementById('veso-manifest-link') as HTMLLinkElement | null;
  if (!manifestEl) return;

  const isCustomIcon = effectiveIcon !== '/pwa-192x192.png' && effectiveIcon.length > 0 && !isSvg;
  if (!isCustomIcon) {
    if (activeManifestBlobUrl) {
      URL.revokeObjectURL(activeManifestBlobUrl);
      activeManifestBlobUrl = null;
    }
    manifestEl.href = isScannerMode ? '/scanner-manifest.webmanifest' : '/manifest.webmanifest';
    return;
  }

  const absoluteIcon = toAbsoluteAssetUrl(effectiveIcon);
  const iconType = absoluteIcon.startsWith('data:image/jpeg') || /\.jpe?g(\?|$)/i.test(absoluteIcon)
    ? 'image/jpeg'
    : absoluteIcon.startsWith('data:image/webp') || /\.webp(\?|$)/i.test(absoluteIcon)
      ? 'image/webp'
      : 'image/png';

  const iconEntries = [
    { src: absoluteIcon, sizes: '192x192', type: iconType, purpose: 'any' },
    { src: absoluteIcon, sizes: '192x192', type: iconType, purpose: 'maskable' },
    { src: absoluteIcon, sizes: '512x512', type: iconType, purpose: 'any' },
    { src: absoluteIcon, sizes: '512x512', type: iconType, purpose: 'maskable' },
  ];

  let scannerStartUrl = `${window.location.origin}/escaner`;
  if (isScannerMode) {
    try {
      const aliado = new URLSearchParams(window.location.search).get('aliado');
      if (aliado) {
        scannerStartUrl = `${window.location.origin}/escaner?aliado=${encodeURIComponent(aliado)}`;
      }
    } catch {
      // ignore
    }
  }

  const manifestData = isScannerMode
    ? {
        id: '/escaner',
        name: 'VESO Colaborador',
        short_name: 'VESO QR',
        description: 'Acceso exclusivo de colaboradores aliados para escanear Gift Cards VIP.',
        start_url: scannerStartUrl,
        scope: `${window.location.origin}/escaner`,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#412a56',
        theme_color: '#1d1822',
        icons: iconEntries,
      }
    : {
        id: '/',
        name: 'VESO Integral',
        short_name: 'VESO',
        description: 'VESO Dermatología Integral · Puntos, Gift Card, citas y bienestar.',
        start_url: `${window.location.origin}/`,
        scope: `${window.location.origin}/`,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#412a56',
        icons: iconEntries,
      };

  try {
    const serialized = JSON.stringify(manifestData);
    if (activeManifestBlobUrl) {
      URL.revokeObjectURL(activeManifestBlobUrl);
      activeManifestBlobUrl = null;
    }
    const blob = new Blob([serialized], { type: 'application/manifest+json' });
    activeManifestBlobUrl = URL.createObjectURL(blob);
    manifestEl.href = activeManifestBlobUrl;
  } catch {
    manifestEl.href = isScannerMode ? '/scanner-manifest.webmanifest' : '/manifest.webmanifest';
  }
}

// Captura global inmediata de beforeinstallprompt para no perder el evento durante el splash o lazy-loading
let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalAppInstalled = false;
const promptSubscribers = new Set<() => void>();

function notifyPromptSubscribers() {
  promptSubscribers.forEach((cb) => cb());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    globalAppInstalled = false;
    notifyPromptSubscribers();
  });
  window.addEventListener('appinstalled', () => {
    globalAppInstalled = true;
    globalDeferredPrompt = null;
    notifyPromptSubscribers();
  });
}

function detectPlatform() {
  if (typeof window === 'undefined') {
    return { isIOS: false, isAndroid: false, isIOSSafari: false, isInAppBrowser: false };
  }
  const ua = window.navigator.userAgent || '';
  const uaLower = ua.toLowerCase();
  const isIPadDesktopUA =
    window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints || 0) > 1;
  const isIOS = /iphone|ipad|ipod/.test(uaLower) || isIPadDesktopUA;
  const isAndroid = /android/.test(uaLower);
  const isInAppBrowser =
    /fban|fbav|instagram|whatsapp|line\/|twitter|tiktok|micromessenger|wv\)/i.test(ua);
  const isNonSafariIOS = /crios|fxios|edgios|opios/i.test(ua);
  const isIOSSafari = isIOS && !isInAppBrowser && !isNonSafariIOS && /safari/i.test(ua);
  return { isIOS, isAndroid, isIOSSafari, isInAppBrowser };
}

export function usePWAInstall() {
  const [, forceTick] = useState(0);
  const [isStandalone, setIsStandalone] = useState(false);
  const [platform] = useState(() => detectPlatform());

  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const checkInstalled = () => {
      const standalone =
        mq.matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      setIsStandalone(standalone);
    };
    checkInstalled();

    const onSub = () => forceTick((v) => v + 1);
    promptSubscribers.add(onSub);
    mq.addEventListener?.('change', checkInstalled);
    return () => {
      promptSubscribers.delete(onSub);
      mq.removeEventListener?.('change', checkInstalled);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'manual'> => {
    const promptEvent = globalDeferredPrompt;
    if (!promptEvent) return 'manual';
    globalDeferredPrompt = null;
    notifyPromptSubscribers();
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        globalAppInstalled = true;
        notifyPromptSubscribers();
      }
      return outcome;
    } catch {
      return 'manual';
    }
  };

  return {
    canNativePrompt: Boolean(globalDeferredPrompt),
    isInstalled: isStandalone || globalAppInstalled,
    isIOS: platform.isIOS,
    isAndroid: platform.isAndroid,
    isIOSSafari: platform.isIOSSafari,
    isInAppBrowser: platform.isInAppBrowser,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}
