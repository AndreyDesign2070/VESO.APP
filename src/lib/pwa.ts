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

export function applyDynamicManifest(
  isScannerMode: boolean,
  appIconUrl?: string,
  collaboratorIconUrl?: string
): void {
  if (typeof document === 'undefined') return;
  const effectiveIcon = isScannerMode
    ? collaboratorIconUrl || appIconUrl || '/pwa-192x192.png'
    : appIconUrl || '/pwa-192x192.png';

  const favicon = document.getElementById('veso-favicon') as HTMLLinkElement | null;
  const apple = document.getElementById('veso-apple-icon') as HTMLLinkElement | null;
  if (favicon) favicon.href = effectiveIcon;
  if (apple) apple.href = effectiveIcon;

  const manifestEl = document.getElementById('veso-manifest-link') as HTMLLinkElement | null;
  if (!manifestEl) return;

  const isCustomIcon = effectiveIcon !== '/pwa-192x192.png' && effectiveIcon.length > 0;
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

  const manifestData = isScannerMode
    ? {
        id: '/escaner',
        name: 'VESO Colaborador · Escáner QR',
        short_name: 'VESO QR',
        description: 'Acceso directo para colaboradores aliados de VESO Integral.',
        start_url: `${window.location.origin}/escaner`,
        scope: `${window.location.origin}/escaner`,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#412a56',
        theme_color: '#1d1822',
        icons: [
          { src: absoluteIcon, sizes: '192x192', type: iconType, purpose: 'any maskable' },
          { src: absoluteIcon, sizes: '512x512', type: iconType, purpose: 'any maskable' },
        ],
      }
    : {
        id: '/',
        name: 'VESO Integral',
        short_name: 'VESO Integral',
        description: 'VESO Dermatología Integral · Puntos, Gift Card, citas y bienestar.',
        start_url: `${window.location.origin}/`,
        scope: `${window.location.origin}/`,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#412a56',
        icons: [
          { src: absoluteIcon, sizes: '192x192', type: iconType, purpose: 'any maskable' },
          { src: absoluteIcon, sizes: '512x512', type: iconType, purpose: 'any maskable' },
        ],
      };

  try {
    if (activeManifestBlobUrl) {
      URL.revokeObjectURL(activeManifestBlobUrl);
    }
    const blob = new Blob([JSON.stringify(manifestData)], { type: 'application/manifest+json' });
    activeManifestBlobUrl = URL.createObjectURL(blob);
    manifestEl.href = activeManifestBlobUrl;
  } catch {
    manifestEl.href = isScannerMode ? '/scanner-manifest.webmanifest' : '/manifest.webmanifest';
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const checkInstalled = () => {
      const standalone =
        mq.matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      setIsInstalled(standalone);
    };
    checkInstalled();

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));
    setIsAndroid(/android/.test(ua));

    const handleBefore = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setIsInstalled(false);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    mq.addEventListener?.('change', checkInstalled);
    window.addEventListener('beforeinstallprompt', handleBefore);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      mq.removeEventListener?.('change', checkInstalled);
      window.removeEventListener('beforeinstallprompt', handleBefore);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'manual'> => {
    if (!deferredPrompt) return 'manual';
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
    }
    return outcome;
  };

  return {
    canNativePrompt: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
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
