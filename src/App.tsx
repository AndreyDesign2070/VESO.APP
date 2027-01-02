import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Menu,
  X,
  Settings,
  Home,
  Award,
  Calendar,
  CreditCard,
  Bell,
  BarChart3,
  HeartPulse,
  CheckSquare,
  Info,
  Phone,
  Wallet,
  LogOut,
  LogIn,
  WifiOff,
  Users,
  CalendarDays,
  Camera,
  QrCode,
  Eye,
  EyeOff,
  Pencil,
  Trash2,
  Plus,
  Save,
  Share2,
  Handshake,
  ShieldCheck,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { apiRequest, clearETagCache, setAuthToken, uploadMediaFile } from './lib/api';
import { doctorNamesLabel } from './lib/specialtyDoctors';
import { firebaseAuth } from './lib/firebase';
import {
  isRegistrationInFlight,
  loadOrCreateUserProfile,
  subscribeVesoLiveUpdates,
  waitForActiveRegistration,
} from './lib/vesoFirebaseBackend';
import {
  applyDynamicManifest,
  readCachedMediaConfig,
  registerVesoServiceWorker,
  saveCachedMediaConfig,
  useOnlineStatus,
} from './lib/pwa';
import { showSystemNotification } from './lib/sound';
import { syncPushSubscriptionSilently } from './lib/push';
import { initDiag } from './lib/diag';
import { SplashScreen } from './components/SplashScreen';
import { InstallAppButton } from './components/InstallAppModal';
import { ShareInstallModal } from './components/ShareInstallModal';
import { PlanPaymentReminderModal } from './components/PlanPaymentReminderModal';
import { CollaboratorMarquee } from './components/CollaboratorMarquee';
import { DigitalCardPreview } from './components/DigitalCardPreview';
import { AuthModal } from './components/AuthModal';
import { PasswordInput } from './components/PasswordInput';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AboutContactView, EventsView, PaymentsInfoView } from './components/InfoPagesView';
import type {
  BookingRecord,
  CollaboratorPartner,
  GiftCardRecord,
  GoalChecklistItem,
  NotificationItem,
  PublicBootstrap,
  PublicUser,
  ServiceItem,
  SpecialtyItem,
  StaffAgendaEntry,
  TreatmentProgressEntry,
} from './lib/types';
import { effectivePlanStatus, planBadgeLabel, type PlanRecord } from './lib/vesoPlans';

// Secciones de datos que se pueden recargar por separado (recarga selectiva).
type DataPart = 'giftCards' | 'bookings' | 'notifications' | 'treatment' | 'goals' | 'staffAgenda' | 'users' | 'services' | 'plans';

// Carga diferida y código dividido por pantalla (reglas 27 y 29)
const CollaboratorScannerPage = lazy(() => import('./components/CollaboratorScannerPage'));
const ReservationsUnifiedView = lazy(() => import('./components/ReservationsUnifiedView'));
const MembershipVipView = lazy(() => import('./components/MembershipVipView'));
const TreatmentTrackingView = lazy(() => import('./components/TreatmentTrackingView'));
const NotificationsView = lazy(() => import('./components/NotificationsView'));
const TeamGoalsAgendaView = lazy(() => import('./components/TeamGoalsAgendaView'));
const StatsAdminView = lazy(() => import('./components/StatsAdminView'));
const SettingsGearView = lazy(() => import('./components/SettingsGearView'));
const UsersManagerView = lazy(() => import('./components/UsersManagerView'));
const CollaboratorsView = lazy(() => import('./components/CollaboratorsView'));

type TabId =
  | 'veso'
  | 'puntos'
  | 'eventos'
  | 'membresias'
  | 'notificaciones'
  | 'reservaciones_citas'
  | 'agenda_pacientes'
  | 'reservas'
  | 'colaboradores'
  | 'seguimiento'
  | 'metas'
  | 'estadisticas'
  | 'usuarios'
  | 'escaner_qr'
  | 'quienes'
  | 'contacto'
  | 'pagos'
  | 'configuracion';

const ROLE_BADGE_LABELS: Record<PublicUser['role'], string> = {
  superadmin: 'SuperAdmin',
  admin: 'Admin',
  gerente: 'Gerente',
  empleado: 'Empleado',
  colaborador: 'Colaborador',
  paciente: 'Paciente',
};

function ScreenLoader() {
  return (
    <div className="flex min-h-[220px] items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#e5dce9] border-t-[#412a56]" />
        <p className="text-xs font-semibold text-[#412a56]">Cargando…</p>
      </div>
    </div>
  );
}

export default function App() {
  const isScannerRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/escaner');
  const isOnline = useOnlineStatus();

  const [showSplash, setShowSplash] = useState(() => {
    if (isScannerRoute || typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem('veso_splash_seen') !== '1';
    } catch {
      return false;
    }
  });
  const [scannerMode, setScannerMode] = useState(isScannerRoute);
  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [user, setUser] = useState<PublicUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [cachedMedia] = useState(() => readCachedMediaConfig());
  const [autoOpenInstall, setAutoOpenInstall] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('instalar') === '1'
  );
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    if (typeof window === 'undefined') return 'veso';
    const validTabs = new Set<TabId>([
      'veso',
      'puntos',
      'reservaciones_citas',
      'membresias',
      'eventos',
      'notificaciones',
      'escaner_qr',
      'seguimiento',
      'colaboradores',
      'metas',
      'estadisticas',
      'usuarios',
      'quienes',
      'pagos',
      'contacto',
      'configuracion',
    ]);
    try {
      const fromUrl = new URLSearchParams(window.location.search).get('tab') as TabId | null;
      if (fromUrl === 'agenda_pacientes' || fromUrl === 'reservas') return 'reservaciones_citas';
      if (fromUrl && validTabs.has(fromUrl)) return fromUrl;
      const fromStorage = window.localStorage.getItem('veso_active_tab') as TabId | null;
      if (fromStorage === 'agenda_pacientes' || fromStorage === 'reservas') return 'reservaciones_citas';
      if (fromStorage && validTabs.has(fromStorage)) return fromStorage;
    } catch {
      // ignore
    }
    return 'veso';
  });

  // Datos autenticados
  const [modalSpecialty, setModalSpecialty] = useState<SpecialtyItem | null>(null);
  const [selectedPartner, setSelectedPartner] = useState<CollaboratorPartner | null>(null);
  const [giftCards, setGiftCards] = useState<GiftCardRecord[]>([]);
  const [planRecords, setPlanRecords] = useState<PlanRecord[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifPresets, setNotifPresets] = useState<Array<{ id: string; title: string; body: string; category: string }>>([]);
  const [treatmentLogs, setTreatmentLogs] = useState<TreatmentProgressEntry[]>([]);
  const [goals, setGoals] = useState<GoalChecklistItem[]>([]);
  const [staffAgenda, setStaffAgenda] = useState<StaffAgendaEntry[]>([]);
  const [allUsers, setAllUsers] = useState<PublicUser[]>([]);
  const [allServices, setAllServices] = useState<ServiceItem[]>([]);
  const [toast, setToast] = useState<{ title: string; body: string } | null>(null);
  // Se incrementa cuando cambia un horario ocupado: solo refresca la fecha visible.
  const [slotTick, setSlotTick] = useState(0);
  // Punto 23: desde la ficha del paciente se puede agendar su próxima cita o bloquear horas.
  const [reservationsFocus, setReservationsFocus] = useState<{
    patientId: string;
    tab: 'agendar' | 'bloqueos';
  } | null>(null);

  // Gestión de servicios/puntos directamente en la pestaña Puntos
  const [ptsNewSpecId, setPtsNewSpecId] = useState('');
  const [ptsNewName, setPtsNewName] = useState('');
  const [ptsNewPrice, setPtsNewPrice] = useState(0);
  const [ptsNewPts, setPtsNewPts] = useState(0);
  const [ptsNewValue, setPtsNewValue] = useState(0);
  const [ptsEditing, setPtsEditing] = useState<ServiceItem | null>(null);
  const [ptsBusy, setPtsBusy] = useState(false);

  const [forcedNewPwd, setForcedNewPwd] = useState('');
  const [forcedConfirmPwd, setForcedConfirmPwd] = useState('');
  const [forcedPwdError, setForcedPwdError] = useState<string | null>(null);
  const [forcedPwdBusy, setForcedPwdBusy] = useState(false);

  const persistActiveTab = useCallback((resolvedTab: TabId) => {
    setActiveTab(resolvedTab);
    try {
      window.localStorage.setItem('veso_active_tab', resolvedTab);
      const u = new URL(window.location.href);
      if (resolvedTab === 'veso') {
        u.searchParams.delete('tab');
      } else {
        u.searchParams.set('tab', resolvedTab);
      }
      window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    } catch {
      // ignore
    }
  }, []);

  const handleSplashFinish = useCallback(() => {
    try {
      window.sessionStorage.setItem('veso_splash_seen', '1');
    } catch {
      // ignore
    }
    setShowSplash(false);
  }, []);

  const isAdminOrSuper = Boolean(user && ['superadmin', 'admin'].includes(user.role));
  const isManager = Boolean(user && ['superadmin', 'admin', 'gerente'].includes(user.role));
  const isEmpleado = Boolean(user && user.role === 'empleado');
  const isOperational = isManager || isEmpleado;
  const isStaff = Boolean(user && ['superadmin', 'admin', 'gerente', 'empleado', 'colaborador'].includes(user.role));
  const canUseQrScanner = Boolean(user && (user.role === 'colaborador' || user.role === 'gerente' || user.role === 'empleado'));
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    initDiag();
    registerVesoServiceWorker();
    applyDynamicManifest(
      scannerMode,
      bootstrap?.config.appIconUrl || cachedMedia.appIconUrl,
      bootstrap?.config.collaboratorAppIconUrl || cachedMedia.collaboratorAppIconUrl
    );
  }, [
    scannerMode,
    bootstrap?.config.appIconUrl,
    bootstrap?.config.collaboratorAppIconUrl,
    cachedMedia.appIconUrl,
    cachedMedia.collaboratorAppIconUrl,
  ]);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await apiRequest<PublicBootstrap>('/api/public/bootstrap');
      setBootstrap(data);
      saveCachedMediaConfig({
        splashImageUrl: data.config.splashImageUrl || '',
        appIconUrl: data.config.appIconUrl || '',
        collaboratorAppIconUrl: data.config.collaboratorAppIconUrl || '',
        heroBannerImageUrl: data.config.heroBannerImageUrl || '',
        giftCardImageUrl: data.config.giftCardImageUrl || '',
      });
      setBootError(null);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'No se pudo cargar VESO Integral.');
    }
  }, []);

  const loadProtectedData = useCallback(async (currentUser: PublicUser | null, parts?: DataPart[]) => {
    if (!currentUser) {
      setGiftCards([]);
      setPlanRecords([]);
      setBookings([]);
      setNotifications([]);
      setTreatmentLogs([]);
      setGoals([]);
      setStaffAgenda([]);
      setAllUsers([]);
      setAllServices([]);
      return;
    }

    const mgr = ['superadmin', 'admin', 'gerente'].includes(currentUser.role);
    const opr = mgr || currentUser.role === 'empleado';
    const stf = opr || currentUser.role === 'colaborador';
    // Sin lista de partes se recarga todo (entrada y acciones del usuario).
    // Con lista, solo se piden las secciones que cambiaron: una reserva ya no
    // vuelve a leer puntos, gift cards, metas, usuarios ni servicios.
    const want = (part: DataPart) => !parts || parts.includes(part);
    const wantGc = want('giftCards') && currentUser.role !== 'colaborador';
    const wantBok = want('bookings') && currentUser.role !== 'colaborador';
    const wantNtf = want('notifications');
    const wantTrt = want('treatment');
    const wantGol = want('goals') && stf;
    const wantAg = want('staffAgenda') && stf;
    const wantUsr = want('users') && (opr || currentUser.role === 'colaborador');
    const wantSrv = want('services') && mgr;
    const wantPlans = want('plans');

    const [gcRes, bokRes, ntfRes, trtRes, golRes, agRes, usrRes, srvRes, planRes] = await Promise.all([
      wantGc
        ? apiRequest<{ data: GiftCardRecord[] }>('/api/gift-cards?limit=50').catch(() => ({ data: [] }))
        : Promise.resolve(null),
      wantBok
        ? apiRequest<{ data: BookingRecord[] }>('/api/bookings?limit=50').catch(() => ({ data: [] }))
        : Promise.resolve(null),
      wantNtf
        ? apiRequest<{ data: NotificationItem[]; presets: typeof notifPresets }>('/api/notifications?limit=40').catch(() => ({ data: [], presets: [] }))
        : Promise.resolve(null),
      wantTrt
        ? apiRequest<{ data: TreatmentProgressEntry[] }>('/api/treatment-logs?limit=40').catch(() => ({ data: [] }))
        : Promise.resolve(null),
      wantGol
        ? apiRequest<{ items: GoalChecklistItem[] }>('/api/goals').catch(() => ({ items: [] }))
        : Promise.resolve(null),
      wantAg
        ? apiRequest<{ items: StaffAgendaEntry[] }>('/api/staff-agenda').catch(() => ({ items: [] }))
        : Promise.resolve(null),
      wantUsr
        ? opr
          ? apiRequest<{ data: PublicUser[] }>('/api/users?limit=100&includeDeleted=true').catch(() => null)
          : apiRequest<{ data: PublicUser[] }>('/api/users?role=paciente&limit=100').catch(() => null)
        : Promise.resolve(null),
      wantSrv ? apiRequest<{ items: ServiceItem[] }>('/api/services', { useETag: false }).catch(() => ({ items: [] })) : Promise.resolve(null),
      wantPlans ? apiRequest<{ data: PlanRecord[] }>('/api/plan-registry', { useETag: false }).catch(() => ({ data: [] })) : Promise.resolve(null),
    ]);

    if (gcRes) setGiftCards(gcRes.data || []);
    if (planRes) setPlanRecords(planRes.data || []);
    if (bokRes) setBookings(bokRes.data || []);
    if (ntfRes) {
      setNotifications(ntfRes.data || []);
      setNotifPresets(ntfRes.presets || []);
    }
    if (trtRes) setTreatmentLogs(trtRes.data || []);
    if (golRes) setGoals(golRes.items || []);
    if (agRes) setStaffAgenda(agRes.items || []);
    if (usrRes) setAllUsers(usrRes.data || []);
    if (srvRes) setAllServices(srvRes.items || []);
  }, []);

  useEffect(() => {
    loadBootstrap();
    // Si la app se abrió desde una notificación push, navegar directo a Notificaciones
    try {
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (tabParam === 'notificaciones') {
        persistActiveTab('notificaciones');
      }
    } catch {
      // ignore
    }
    // Escuchar sesión activa de Firebase Auth (persistente al recargar e instalar PWA)
    const unsubscribeAuth = onAuthStateChanged(firebaseAuth, async (fbUser) => {
      if (!fbUser) {
        setUser(null);
        setAuthToken(null);
        loadProtectedData(null);
        setAuthReady(true);
        return;
      }
      try {
        const token = await fbUser.getIdToken();
        setAuthToken(token);
        const profile = isRegistrationInFlight()
          ? (await waitForActiveRegistration()) || (await loadOrCreateUserProfile(fbUser))
          : await loadOrCreateUserProfile(fbUser);
        setUser(profile);
        loadProtectedData(profile);
        void syncPushSubscriptionSilently();
      } catch {
        setUser(null);
      } finally {
        setAuthReady(true);
      }
    });
    return () => {
      unsubscribeAuth();
    };
  }, [loadBootstrap, loadProtectedData, persistActiveTab]);

  // Al tocar una notificación push estando abierta o minimizada, abrir pestaña Notificaciones
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_TAB' && event.data?.tab === 'notificaciones') {
        persistActiveTab('notificaciones');
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [persistActiveTab]);

  // Sincronización en tiempo real vía Firebase Firestore onSnapshot
  useEffect(() => {
    if (!user) return;
    void syncPushSubscriptionSilently();
    return subscribeVesoLiveUpdates(user, {
      onNotification: (title, body) => {
        const t = title || 'Nueva notificación';
        const b = body || '';
        setToast({ title: t, body: b });
        showSystemNotification(t, b, '/?tab=notificaciones');
        window.setTimeout(() => setToast(null), 5000);
        clearETagCache('/api/notifications');
        loadProtectedData(user, ['notifications']);
      },
      onGiftCardsChanged: () => {
        clearETagCache('/api/gift-cards');
        loadProtectedData(user, ['giftCards']);
      },
      onPlansChanged: () => {
        clearETagCache('/api/plan-registry');
        loadProtectedData(user, ['plans']);
      },
      onBookingsChanged: () => {
        clearETagCache('/api/bookings');
        loadProtectedData(user, ['bookings', 'staffAgenda']);
      },
      onGoalsChanged: () => {
        clearETagCache('/api/goals');
        loadProtectedData(user, ['goals']);
      },
      onSlotsChanged: () => {
        // Cambió un horario ocupado de hoy: se refresca solo la fecha visible,
        // no se vuelven a pedir los demás datos.
        setSlotTick((tick) => tick + 1);
      },
      onConfigChanged: () => {
        clearETagCache('/api/public/bootstrap');
        loadBootstrap();
      },
    });
  }, [user, loadBootstrap, loadProtectedData]);

  const handleLogout = async () => {
    await apiRequest('/api/auth/logout', { method: 'POST', retries: 0 }).catch(() => undefined);
    setAuthToken(null);
    setUser(null);
    persistActiveTab('veso');
    try {
      window.localStorage.removeItem('veso_settings_section');
      window.localStorage.removeItem('veso_stats_subtab');
    } catch {
      // ignore
    }
    setDrawerOpen(false);
    loadProtectedData(null);
  };

  const handleUploadProfilePhoto = async (file?: File) => {
    if (!file || !user) return;
    try {
      const uploaded = await uploadMediaFile(file, 'profile', 'public', `${user.fullName} - ${user.username}`);
      const res = await apiRequest<{ user: PublicUser }>('/api/auth/avatar', {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: uploaded.url }),
      });
      setUser(res.user);
      setToast({ title: 'Foto de perfil actualizada', body: 'Tu foto quedó guardada correctamente.' });
      window.setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setToast({
        title: 'No se pudo subir la foto',
        body: err instanceof Error ? err.message : 'Intenta con otra imagen.',
      });
      window.setTimeout(() => setToast(null), 4000);
    }
  };

  const handleSelectPartnerFromMarquee = (partner: CollaboratorPartner) => {
    setSelectedPartner(partner);
    persistActiveTab('membresias');
  };

  const navigate = (tab: TabId) => {
    const resolvedTab: TabId =
      tab === 'agenda_pacientes' || tab === 'reservas' ? 'reservaciones_citas' : tab;
    if (['seguimiento', 'metas', 'estadisticas', 'configuracion', 'notificaciones', 'escaner_qr'].includes(resolvedTab) && !user) {
      setAuthMode('login');
      setShowAuth(true);
      setDrawerOpen(false);
      return;
    }
    persistActiveTab(resolvedTab);
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const refreshServicesAndBootstrap = async () => {
    clearETagCache('/api/public/bootstrap');
    clearETagCache('/api/services');
    await Promise.all([loadBootstrap(), loadProtectedData(user)]);
  };

  const handlePtsAddService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ptsNewName.trim() || !bootstrap) return;
    setPtsBusy(true);
    try {
      await apiRequest('/api/services', {
        method: 'POST',
        body: JSON.stringify({
          specialtyId: ptsNewSpecId || bootstrap.specialties[0]?.id || '',
          name: ptsNewName.trim(),
          description: '',
          price: Math.max(0, Number(ptsNewPrice) || 0),
          pointsAwarded: Math.max(0, Math.round(Number(ptsNewPts) || 0)),
          pointsValue: Math.max(0, Math.round(Number(ptsNewValue) || 0)),
          durationMinutes: 0,
          availableDays: [],
          availableHours: [],
          doctors: [],
          isActive: true,
        }),
      });
      setPtsNewName('');
      setPtsNewPrice(0);
      setPtsNewPts(0);
      await refreshServicesAndBootstrap();
      setToast({ title: 'Servicio agregado', body: 'Ya aparece en la lista de puntos y servicios.' });
      window.setTimeout(() => setToast(null), 3500);
    } catch (err) {
      setToast({ title: 'Error', body: err instanceof Error ? err.message : 'No se pudo crear el servicio.' });
      window.setTimeout(() => setToast(null), 4000);
    } finally {
      setPtsBusy(false);
    }
  };

  const handlePtsToggleActive = async (srv: ServiceItem) => {
    setPtsBusy(true);
    try {
      await apiRequest(`/api/services/${srv.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...srv, isActive: !srv.isActive }),
      });
      await refreshServicesAndBootstrap();
    } catch {
      // handled silently
    } finally {
      setPtsBusy(false);
    }
  };

  const handlePtsSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ptsEditing) return;
    setPtsBusy(true);
    try {
      await apiRequest(`/api/services/${ptsEditing.id}`, {
        method: 'PUT',
        body: JSON.stringify(ptsEditing),
      });
      setPtsEditing(null);
      await refreshServicesAndBootstrap();
      setToast({ title: 'Servicio actualizado', body: 'Los puntos y datos se actualizaron correctamente.' });
      window.setTimeout(() => setToast(null), 3500);
    } catch (err) {
      setToast({ title: 'Error', body: err instanceof Error ? err.message : 'No se pudo guardar.' });
      window.setTimeout(() => setToast(null), 4000);
    } finally {
      setPtsBusy(false);
    }
  };

  const handlePtsDelete = async (srv: ServiceItem) => {
    setPtsBusy(true);
    try {
      await apiRequest(`/api/services/${srv.id}`, { method: 'DELETE' });
      await refreshServicesAndBootstrap();
    } catch {
      // handled silently
    } finally {
      setPtsBusy(false);
    }
  };

  if (scannerMode) {
    return (
      <Suspense fallback={<ScreenLoader />}>
        <CollaboratorScannerPage
          iconUrl={
            bootstrap?.config.collaboratorAppIconUrl ||
            cachedMedia.collaboratorAppIconUrl ||
            bootstrap?.config.appIconUrl ||
            cachedMedia.appIconUrl ||
            '/pwa-192x192.png'
          }
          onExitToApp={() => {
            window.close();
          }}
        />
      </Suspense>
    );
  }

  if (showSplash) {
    const rawSplash = bootstrap?.config.splashImageUrl || cachedMedia.splashImageUrl || '';
    const resolvedSplashUrl =
      !rawSplash || rawSplash === '/splash-veso.jpg'
        ? '/assets/aistudio/IMAGEN_1_1f1d66ea.jpg'
        : rawSplash;
    // El video de la pantalla de inicio viaja con la app (public/assets/splash-veso.mp4).
    const rawSplashVideo = '/assets/splash-veso.mp4';
    return (
      <SplashScreen
        imageUrl={resolvedSplashUrl}
        videoUrl={rawSplashVideo || undefined}
        tagline={bootstrap?.config.heroTitle || 'Tu piel en las mejores manos'}
        onFinish={handleSplashFinish}
      />
    );
  }

  if (!bootstrap) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#422556] px-6 text-center">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/25 border-t-white" aria-hidden />
        <p className="mt-4 text-sm font-semibold text-white/80">{bootError || 'Cargando…'}</p>
        {bootError && (
          <button
            type="button"
            onClick={loadBootstrap}
            className="mt-4 min-h-[44px] rounded-xl bg-white px-5 text-sm font-semibold text-[#422556]"
          >
            Reintentar
          </button>
        )}
      </div>
    );
  }

  const { config, specialties, services, combos, collaborators, events, registrationFields } = bootstrap;

  // Ventanas exclusivas del menú lateral (Colaboradores siempre en la posición #4 para TODOS los roles)
  const sideMenuItems: Array<{ id: TabId; label: string; icon: React.ReactNode; show: boolean }> = [
    {
      id: 'reservaciones_citas',
      label: 'Reservación y citas',
      icon: <CalendarDays className="h-4 w-4" />,
      show: true,
    },
    { id: 'escaner_qr', label: 'Escáner QR', icon: <QrCode className="h-4 w-4" />, show: canUseQrScanner },
    ...(canUseQrScanner ? [{ id: 'colaboradores' as TabId, label: 'Colaboradores', icon: <Handshake className="h-4 w-4" />, show: true }] : []),
    { id: 'seguimiento', label: 'Seguimiento', icon: <HeartPulse className="h-4 w-4" />, show: true },
    { id: 'membresias', label: 'Membresías', icon: <CreditCard className="h-4 w-4" />, show: true },
    ...(!canUseQrScanner ? [{ id: 'colaboradores' as TabId, label: 'Colaboradores', icon: <Handshake className="h-4 w-4" />, show: true }] : []),
    { id: 'metas', label: 'Empleados', icon: <CheckSquare className="h-4 w-4" />, show: isStaff },
    { id: 'estadisticas', label: 'Estadísticas y roles', icon: <BarChart3 className="h-4 w-4" />, show: isManager },
    { id: 'usuarios', label: 'Usuarios', icon: <Users className="h-4 w-4" />, show: isManager },
    { id: 'quienes', label: 'Quiénes somos', icon: <Info className="h-4 w-4" />, show: true },
    { id: 'pagos', label: 'Pagos y cuentas', icon: <Wallet className="h-4 w-4" />, show: true },
    { id: 'contacto', label: 'Contacto', icon: <Phone className="h-4 w-4" />, show: true },
    { id: 'configuracion', label: 'Configuración', icon: <Settings className="h-4 w-4" />, show: isManager },
  ];

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <ScreenLoader />
      </div>
    );
  }

  if (!user) {
    return (
      <AuthModal
        config={config}
        registrationFields={registrationFields}
        initialMode="login"
        fullScreen
        onOpenScanner={() => {
          window.location.assign('/escaner');
        }}
        onSuccess={(loggedUser) => {
          setUser(loggedUser);
          loadProtectedData(loggedUser);
        }}
      />
    );
  }

  const patientsList = allUsers.filter((u) => u.role === 'paciente' && !u.deletedAt);
  const staffList = allUsers.filter((u) => u.role !== 'paciente' && !u.deletedAt);
  const myActiveGiftCard =
    user.role === 'paciente'
      ? giftCards.find((g) => g.ownerUserId === user.id && g.status !== 'anulada' && !g.deletedAt)
      : undefined;
  const myActivePlan =
    user.role === 'paciente'
      ? planRecords.find((p) => p.userId === user.id && effectivePlanStatus(p) === 'activo') || null
      : null;
  const managerServices = allServices.length > 0 ? allServices : services;

  return (
    <div className="min-h-screen max-w-full overflow-x-clip bg-white text-[#1d1822] veso-mesh-canvas">
      {/* Menú lateral fijo en computadora/tablet */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-[#e5dce9] lg:bg-[#f6f3f8] veso-glass-sidebar">
        <div className="flex items-center gap-3 border-b border-[#e5dce9] px-5 py-4">
          <img
            src={config.appIconUrl || '/pwa-192x192.png'}
            alt={config.appName}
            className="h-10 w-10 rounded-full object-cover"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[#412a56]">{config.appName}</p>
            <p className="truncate text-[11px] font-semibold text-[#e290a5]">{config.tagline}</p>
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {sideMenuItems.filter((i) => i.show).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`flex w-full min-h-[42px] items-center justify-between gap-2 rounded-xl px-3.5 text-sm font-semibold transition-colors cursor-pointer ${
                activeTab === item.id
                  ? 'bg-[#412a56] text-[#ffb5c0]'
                  : 'text-[#412a56] hover:bg-[#fff0f3]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'notificaciones' && unreadCount > 0 && (
                <span className="rounded-full bg-[#ffb5c0] px-2 py-0.5 text-[10px] font-bold text-[#412a56] tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="border-t border-[#e5dce9] p-4">
          {user ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <label className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[#e290a5] bg-[#412a56] text-xs font-bold text-white" title="Cambiar foto de perfil">
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt={user.fullName} className="h-full w-full object-cover" />
                  ) : (
                    <span>{user.fullName.slice(0, 2).toUpperCase()}</span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-[#1d1822]/45 opacity-0 transition-opacity hover:opacity-100">
                    <Camera className="h-3.5 w-3.5 text-white" />
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      handleUploadProfilePhoto(f);
                    }}
                  />
                </label>
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-xs font-bold text-[#412a56]">{user.fullName}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-block rounded-md bg-[#412a56] px-2 py-0.5 text-[10px] font-bold text-[#e290a5]">
                      {ROLE_BADGE_LABELS[user.role]}
                    </span>
                    {!isAdminOrSuper && (
                      <span className="text-[11px] font-semibold text-[#1d1822]/65 tabular-nums">{user.points} pts</span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full min-h-[40px] items-center justify-center gap-2 rounded-xl border border-[#e5dce9] bg-white text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Cerrar sesión
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setShowAuth(true);
              }}
              className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#412a56] text-xs font-semibold text-white cursor-pointer"
            >
              <LogIn className="h-4 w-4 text-[#e290a5]" />
              Iniciar sesión
            </button>
          )}
        </div>
      </aside>

      {/* Menú lateral móvil (drawer) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#1d1822]/60" onClick={() => setDrawerOpen(false)} />
          <div
            className="relative z-10 flex h-full w-72 flex-col bg-white p-4 shadow-2xl veso-fade-in veso-glass-light"
            style={{ paddingTop: 'calc(1rem + env(safe-area-inset-top))' }}
          >
            <div className="flex items-center justify-between border-b border-[#e5dce9] pb-3">
              <div className="flex items-center gap-2.5">
                <img src={config.appIconUrl || '/pwa-192x192.png'} alt={config.appName} className="h-9 w-9 rounded-full object-cover" />
                <span className="text-sm font-bold text-[#412a56]">{config.appName}</span>
              </div>
              <button type="button" onClick={() => setDrawerOpen(false)} className="flex h-10 w-10 items-center justify-center rounded-full text-[#412a56]" aria-label="Cerrar menú">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="mt-3 flex-1 space-y-1 overflow-y-auto">
              {sideMenuItems.filter((i) => i.show).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold ${
                    activeTab === item.id ? 'bg-[#412a56] text-white' : 'text-[#412a56]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
            <div className="space-y-2 border-t border-[#e5dce9] pt-3">
              <div className="flex items-center gap-2.5 px-1">
                <label
                  className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[#e290a5] bg-[#412a56] text-xs font-bold text-white"
                  title="Cambiar foto de perfil"
                >
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt={user.fullName} className="h-full w-full object-cover" />
                  ) : (
                    <span>{user.fullName.slice(0, 2).toUpperCase()}</span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-[#1d1822]/45 opacity-80 sm:opacity-0 sm:hover:opacity-100">
                    <Camera className="h-3.5 w-3.5 text-white" />
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      handleUploadProfilePhoto(f);
                    }}
                  />
                </label>
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-xs font-bold text-[#412a56]">{user.fullName}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-block rounded-md bg-[#412a56] px-2 py-0.5 text-[10px] font-bold text-[#e290a5]">
                      {ROLE_BADGE_LABELS[user.role]}
                    </span>
                    {!isAdminOrSuper && (
                      <span className="text-[11px] font-semibold text-[#1d1822]/65 tabular-nums">{user.points} pts</span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#e5dce9] bg-[#f6f3f8] text-xs font-semibold text-[#412a56] cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Área principal */}
      <div className="lg:pl-64 max-w-full overflow-x-clip">
        {/* Encabezado compacto */}
        <header
          className="sticky top-0 z-30 flex min-h-[calc(4rem+env(safe-area-inset-top))] items-center justify-between gap-2 border-b border-[#e5dce9] bg-white/95 px-3 pb-0 backdrop-blur-md sm:px-6 max-w-full veso-glass-nav"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#412a56] hover:bg-[#f6f3f8] lg:hidden"
              aria-label="Abrir menú"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => navigate('veso')}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
            >
              <img
                src={config.appIconUrl || '/pwa-192x192.png'}
                alt="VESO"
                className="h-8 w-8 shrink-0 rounded-full object-cover lg:hidden"
              />
              <span className="flex min-w-0 flex-col items-start leading-tight">
                <span className="truncate text-[13px] sm:text-base font-bold tracking-tight text-[#412a56]">
                  {config.appName}
                </span>
                <span
                  className="mt-0.5 inline-flex shrink-0 items-center rounded-md bg-[#ffb5c0] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#412a56]"
                  aria-label={`Rol activo: ${ROLE_BADGE_LABELS[user.role]}`}
                >
                  {ROLE_BADGE_LABELS[user.role]}
                </span>
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <InstallAppButton
              label="Crear icono"
              compact
              labelClassName="hidden min-[390px]:inline"
              iconUrl={config.appIconUrl}
              appTitle={config.appName}
              autoOpen={autoOpenInstall}
              onAutoOpenConsumed={() => {
                setAutoOpenInstall(false);
                if (typeof window !== 'undefined' && window.location.search.includes('instalar=')) {
                  try {
                    const u = new URL(window.location.href);
                    u.searchParams.delete('instalar');
                    window.history.replaceState({}, '', u.pathname + u.search + u.hash);
                  } catch {
                    // ignore
                  }
                }
              }}
            />
            {user ? (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#f6f3f8] text-[#412a56] transition-colors hover:bg-[#fff0f3] cursor-pointer"
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setShowAuth(true);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#412a56] px-3.5 text-xs font-semibold text-white cursor-pointer"
              >
                Entrar
              </button>
            )}
          </div>
        </header>

        {/* Carrusel superior continuo hacia la izquierda de colaboradores */}
        <CollaboratorMarquee collaborators={collaborators} onSelect={handleSelectPartnerFromMarquee} />

        {/* Aviso sin conexión */}
        {!isOnline && (
          <div className="flex items-center justify-center gap-2 bg-[#412a56] px-4 py-2 text-xs font-semibold text-white">
            <WifiOff className="h-4 w-4 text-[#e290a5]" />
            Sin conexión. Mostrando datos guardados temporalmente.
          </div>
        )}

        {/* Toast de notificación en vivo */}
        {toast && (
          <div className="fixed right-4 top-20 z-50 max-w-xs rounded-2xl bg-[#412a56] p-4 text-white shadow-2xl veso-fade-in veso-glass-toast">
            <p className="text-xs font-bold text-[#ffb5c0]">{toast.title}</p>
            <p className="mt-1 text-xs text-white/90">{toast.body}</p>
          </div>
        )}

        {/* Contenido principal */}
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-5 sm:px-6 lg:pb-24">
          <ErrorBoundary>
            <Suspense fallback={<ScreenLoader />}>
              {activeTab === 'veso' && (
                <div className="space-y-6 veso-fade-in">
                  {/* Hero */}
                  <section className="relative overflow-hidden rounded-3xl bg-[#412a56] p-5 text-white sm:p-8 veso-mesh-bg veso-bento-card">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -left-10 -top-12 h-44 w-44 rounded-full bg-[#ffb5c0]/25 blur-3xl veso-parallax-orb"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-14 right-6 h-48 w-48 rounded-full bg-[#e290a5]/30 blur-3xl veso-parallax-orb-slow"
                    />
                    {config.heroBannerImageUrl && (
                      <>
                        <img
                          src={config.heroBannerImageUrl}
                          alt=""
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 h-full w-full object-cover veso-parallax-bg"
                          referrerPolicy="no-referrer"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-[#412a56]/72" />
                      </>
                    )}
                    <div className="relative flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between veso-parallax-layer">
                      <div className="max-w-xl min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-veso-script text-xl text-[#ffb5c0]">{config.tagline}</p>
                            <h1 className="mt-1 text-2xl sm:text-4xl font-bold tracking-tight text-balance">
                              {config.heroTitle}
                            </h1>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowShareModal(true)}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ffb5c0] text-[#412a56] hover:bg-[#e290a5] cursor-pointer sm:hidden"
                            aria-label="Compartir"
                            title="Compartir"
                          >
                            <Share2 className="h-4 w-4" />
                          </button>
                        </div>
                        <p className="mt-2 text-sm leading-relaxed text-white/85">
                          {config.heroSubtitle}
                        </p>
                        <div className="mt-5 flex flex-wrap gap-2.5">
                          {isAdminOrSuper ? (
                            <>
                              <button
                                type="button"
                                onClick={() => navigate('configuracion')}
                                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-5 text-sm font-bold text-[#412a56] cursor-pointer"
                              >
                                <Settings className="h-4 w-4" />
                                Configuración
                              </button>
                              <button
                                type="button"
                                onClick={() => navigate('usuarios')}
                                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-white/15 px-5 text-sm font-semibold text-white cursor-pointer"
                              >
                                <Users className="h-4 w-4 text-[#ffb5c0]" />
                                Usuarios
                              </button>
                              <button
                                type="button"
                                onClick={() => navigate('estadisticas')}
                                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-white/15 px-5 text-sm font-semibold text-white cursor-pointer"
                              >
                                <BarChart3 className="h-4 w-4 text-[#ffb5c0]" />
                                Estadísticas
                              </button>
                            </>
                          ) : (
                            <>
                              {canUseQrScanner ? (
                                <button
                                  type="button"
                                  onClick={() => navigate('escaner_qr')}
                                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-5 text-sm font-bold text-[#412a56] cursor-pointer"
                                >
                                  <QrCode className="h-4 w-4" />
                                  Escáner QR
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => navigate('reservaciones_citas')}
                                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#ffb5c0] px-5 text-sm font-bold text-[#412a56] cursor-pointer"
                                >
                                  <CalendarDays className="h-4 w-4" />
                                  Ver agenda disponible
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => navigate('membresias')}
                                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-white/15 px-5 text-sm font-semibold text-white cursor-pointer"
                              >
                                <CreditCard className="h-4 w-4 text-[#ffb5c0]" />
                                Gift Card VESO
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 self-start sm:flex-col sm:items-end sm:self-start">
                        <button
                          type="button"
                          onClick={() => setShowShareModal(true)}
                          className="hidden sm:inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ffb5c0] text-[#412a56] hover:bg-[#e290a5] cursor-pointer shadow-sm"
                          aria-label="Compartir"
                          title="Compartir"
                        >
                          <Share2 className="h-4 w-4" />
                        </button>
                        {user && (
                          <div className="rounded-2xl border border-[#ffb5c0]/60 bg-white/12 px-4 py-2.5 text-left sm:text-right backdrop-blur-sm veso-glass-dark">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#ffb5c0]">
                              Bienvenido/a
                            </p>
                            <p className="text-sm font-bold leading-tight text-white sm:text-base">
                              {user.fullName}
                            </p>
                            <p className="text-[11px] font-medium text-white/75">
                              @{user.username}
                            </p>
                            {myActivePlan && (
                              <span className="mt-1 inline-flex items-center gap-1 rounded-lg bg-[#ffb5c0] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#412a56]">
                                <Award className="h-3 w-3" />
                                {planBadgeLabel(myActivePlan.planName)}
                              </span>
                            )}
                          </div>
                        )}
                        <img
                          src={config.appIconUrl || '/pwa-192x192.png'}
                          alt={config.appName}
                          className="hidden h-24 w-24 shrink-0 rounded-full border-4 border-[#ffb5c0] object-cover shadow-lg sm:block"
                        />
                      </div>
                    </div>
                  </section>

                  {/* Punto 41 del Word: la doctora recortada, sin recuadro, sobre el fondo de la pagina */}
                  {config.doctorPhotoUrl ? (
                    <section className="relative mt-2 flex flex-col items-center gap-2 overflow-hidden rounded-3xl bg-[#f7f2e8] px-4 pt-4 sm:block sm:px-6 sm:pt-6">
                      <div className="w-full sm:max-w-[58%] sm:pb-6">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#412a56]/55">
                          Conoce a tu doctora
                        </p>
                        <p className="mt-1 text-lg font-bold leading-tight text-[#412a56] sm:text-2xl">
                          Dra. Verónica Solís Bowen
                        </p>
                        <p className="text-xs font-semibold text-[#d97b90] sm:text-sm">
                          Dermatología · VESO Dermatología Integral
                        </p>
                        <p className="mt-2 max-w-md text-xs leading-relaxed text-[#1d1822]/70 sm:text-sm">
                          Atención médica centrada en el bienestar integral de la piel, el cabello y las uñas.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            const derm = specialties.find((sp) => /dermatolog/i.test(sp.name));
                            if (derm) setModalSpecialty(derm);
                          }}
                          className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#412a56] px-4 text-xs font-bold text-white hover:bg-[#352147] cursor-pointer sm:w-auto sm:self-start"
                        >
                          <Award className="h-4 w-4 text-[#ffb5c0]" />
                          Ver su tarjeta digital
                        </button>
                      </div>
                      <img
                        src={config.doctorPhotoUrl}
                        alt="Dra. Verónica Solís Bowen"
                        className="pointer-events-none h-56 w-auto max-w-[70%] shrink-0 object-contain object-bottom drop-shadow-sm sm:absolute sm:bottom-0 sm:right-6 sm:mx-0 sm:h-64 sm:max-w-none"
                      />
                    </section>
                  ) : null}

                  {/* Plan activo del paciente */}
                  {myActivePlan && (
                    <section>
                      <button
                        type="button"
                        onClick={() => navigate('membresias')}
                        className="w-full overflow-hidden rounded-3xl border border-[#ffb5c0] bg-white p-4 text-left transition-transform hover:scale-[1.005] cursor-pointer sm:flex sm:items-center sm:justify-between sm:gap-4 veso-bento-card"
                      >
                        <div className="flex items-center gap-4">
                          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[#412a56] text-[#ffb5c0] veso-mesh-card">
                            <Award className="h-7 w-7" />
                          </div>
                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-wide text-[#412a56]/75">
                              Tu membresía VESO
                            </p>
                            <p className="text-base font-bold text-[#412a56]">
                              {planBadgeLabel(myActivePlan.planName)}
                            </p>
                            <p className="text-xs text-[#1d1822]/70 tabular-nums">
                              ${Number(myActivePlan.planPrice || 0).toFixed(2)} / mes
                              {myActivePlan.nextPaymentDate ? ` · próximo pago ${myActivePlan.nextPaymentDate}` : ''}
                            </p>
                          </div>
                        </div>
                        <span className="mt-3 inline-flex min-h-[38px] items-center justify-center rounded-xl bg-[#412a56] px-4 text-xs font-bold text-[#ffb5c0] sm:mt-0">
                          Ver mi plan
                        </span>
                      </button>
                    </section>
                  )}

                  {/* Gift Card activa del paciente (solo si posee una) */}
                  {myActiveGiftCard && (
                    <section>
                      <button
                        type="button"
                        onClick={() => navigate('membresias')}
                        className="w-full overflow-hidden rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-4 text-left transition-transform hover:scale-[1.005] cursor-pointer sm:flex sm:items-center sm:justify-between sm:gap-4 veso-bento-card"
                      >
                        <div className="flex items-center gap-4">
                          {(myActiveGiftCard.imageUrl || config.giftCardImageUrl) ? (
                            <img
                              src={myActiveGiftCard.imageUrl || config.giftCardImageUrl}
                              alt="Tu Gift Card VESO"
                              className="h-16 w-28 shrink-0 rounded-2xl border border-[#ffb5c0] object-cover"
                            />
                          ) : (
                            <div className="flex h-16 w-28 shrink-0 items-center justify-center rounded-2xl bg-[#412a56] text-[#ffb5c0] veso-mesh-card">
                              <CreditCard className="h-7 w-7" />
                            </div>
                          )}
                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-wide text-[#412a56]/75">
                              {myActiveGiftCard.cardType === 'vip' ? 'Tu Gift Card VIP VESO' : 'Tu Gift Card de regalo'}
                            </p>
                            <p className="text-base font-bold text-[#412a56] tabular-nums">
                              Saldo ${myActiveGiftCard.balanceUsd.toFixed(2)} · {myActiveGiftCard.points} pts
                            </p>
                            <p className="font-mono text-xs font-bold tracking-wider text-[#412a56]/85">
                              {myActiveGiftCard.code}
                            </p>
                          </div>
                        </div>
                        <span className="mt-3 inline-flex min-h-[38px] items-center justify-center rounded-xl bg-[#412a56] px-4 text-xs font-bold text-[#ffb5c0] sm:mt-0 veso-neu-cta">
                          Ver mi tarjeta
                        </span>
                      </button>
                    </section>
                  )}

                  {/* Especialidades: tarjeta digital se abre en modal al hacer clic */}
                  <section className="space-y-4">
                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <h2 className="text-xl font-bold text-[#412a56]">Especialidades y médicos</h2>
                        <p className="text-xs text-[#1d1822]/70">
                          Toca una especialidad o doctora para abrir su tarjeta de presentación digital.
                        </p>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {[...specialties]
                        .sort((a, b) => {
                          const norm = (v: string) =>
                            v
                              .normalize('NFD')
                              .replace(/[\u0300-\u036f]/g, '')
                              .toLowerCase();
                          const aDerm = norm(a.name).includes('dermatolog') ? 0 : 1;
                          const bDerm = norm(b.name).includes('dermatolog') ? 0 : 1;
                          return aDerm - bDerm;
                        })
                        .map((spec, idx) => (
                          <button
                            key={spec.id}
                            type="button"
                            onClick={() => setModalSpecialty(spec)}
                            className={`rounded-3xl border text-left transition-colors hover:border-[#412a56] cursor-pointer veso-bento-card ${
                              idx === 0
                                ? 'sm:col-span-2 lg:col-span-2 border-[#ffb5c0] bg-[#fff0f3]/90 p-5 sm:p-6 shadow-sm'
                                : 'border-[#ffb5c0]/80 bg-white/90 p-4 hover:bg-[#fff0f3]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className={idx === 0 ? 'text-lg sm:text-xl font-bold text-[#412a56]' : 'text-sm font-bold text-[#412a56]'}>
                                  {spec.name}
                                </p>
                                <p className={`mt-1 font-semibold text-[#e290a5] ${idx === 0 ? 'text-sm' : 'text-xs'}`}>
                                  {doctorNamesLabel(spec, '')}
                                </p>
                                <p className={`mt-1 text-[#1d1822]/65 ${idx === 0 ? 'text-xs sm:text-sm' : 'text-xs'}`}>
                                  {spec.scheduleHint}
                                </p>
                                <span
                                  className={`mt-3 inline-block rounded-lg font-bold ${
                                    idx === 0
                                      ? 'bg-[#412a56] px-3 py-1 text-[11px] text-[#ffb5c0]'
                                      : 'bg-[#fff0f3] px-2.5 py-0.5 text-[10px] text-[#412a56]'
                                  }`}
                                >
                                  Ver tarjeta digital
                                </span>
                              </div>
                              {spec.cardImageUrl && (
                                <img
                                  src={spec.cardImageUrl}
                                  alt={spec.name}
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                                  }}
                                  className={
                                    idx === 0
                                      ? 'h-16 w-20 sm:h-20 sm:w-28 shrink-0 rounded-2xl border border-[#ffb5c0] object-cover'
                                      : 'h-12 w-14 sm:h-14 sm:w-16 shrink-0 rounded-xl border border-[#ffb5c0]/80 object-cover'
                                  }
                                  referrerPolicy="no-referrer"
                                />
                              )}
                            </div>
                          </button>
                        ))}
                    </div>
                  </section>

                  {/* Accesos rápidos en una mano (Bento compacto) */}
                  <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                      { id: 'quienes' as TabId, title: 'Quiénes somos', sub: 'Filosofía y equipo', wide: false },
                      { id: 'pagos' as TabId, title: 'Pagos y QR', sub: 'Cuentas para copiar', wide: false },
                      { id: 'contacto' as TabId, title: 'Contacto', sub: config.scheduleHours || 'Teléfonos y WhatsApp', wide: false },
                      { id: 'seguimiento' as TabId, title: 'Seguimiento', sub: 'Avance clínico 1 a 10', wide: false },
                    ].map((tile) => (
                      <button
                        key={tile.id}
                        type="button"
                        onClick={() => navigate(tile.id)}
                        className="rounded-3xl border border-[#ffb5c0] bg-[#fff0f3]/90 p-4 text-left transition-colors hover:border-[#412a56] cursor-pointer veso-bento-card veso-neu-btn"
                      >
                        <p className="text-sm font-bold text-[#412a56]">{tile.title}</p>
                        <p className="mt-0.5 text-xs text-[#1d1822]/70">{tile.sub}</p>
                      </button>
                    ))}
                  </section>
                </div>
              )}

              {activeTab === 'puntos' && (
                <div className="space-y-6 veso-fade-in">
                  <div className="relative overflow-hidden rounded-3xl bg-[#412a56] p-6 text-white veso-mesh-card veso-bento-card">
                    <p className="text-xs font-semibold text-[#ffb5c0]">
                      {isManager ? 'CONTROL DE PUNTOS Y SERVICIOS VESO' : 'MIS PUNTOS VESO'}
                    </p>
                    <h2 className="mt-1 text-3xl font-bold tabular-nums">
                      {isManager
                        ? `${allUsers.reduce((acc, u) => acc + (u.points || 0), 0)} pts emitidos`
                        : `${user.points} puntos`}
                    </h2>
                    <p className="mt-1 text-sm text-white/85">
                      {isManager
                        ? 'Agrega, edita, oculta o elimina servicios y define cuántos puntos otorga cada uno.'
                        : 'Consulta tus puntos acumulados y descubre cuántos puntos suma cada servicio de VESO.'}
                    </p>
                  </div>

                  {isManager ? (
                    <div className="space-y-4">
                      {/* Formulario rápido para agregar servicio desde Puntos */}
                      <form onSubmit={handlePtsAddService} className="grid gap-3 rounded-3xl border border-[#ffb5c0] bg-[#fff0f3] p-5 sm:grid-cols-6 items-end">
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">Especialidad</label>
                          <select
                            value={ptsNewSpecId || specialties[0]?.id || ''}
                            onChange={(e) => setPtsNewSpecId(e.target.value)}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-2.5 text-xs font-semibold text-[#412a56]"
                          >
                            <option value="">Sin asignar</option>
                            {specialties.map((sp) => (
                              <option key={sp.id} value={sp.id}>{sp.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">Servicio *</label>
                          <input
                            required
                            value={ptsNewName}
                            onChange={(e) => setPtsNewName(e.target.value)}
                            placeholder="Nombre del servicio"
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">Precio $</label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={ptsNewPrice}
                            onChange={(e) => setPtsNewPrice(Number(e.target.value) || 0)}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">Puntos que gana</label>
                          <input
                            type="number"
                            min={0}
                            value={ptsNewPts}
                            onChange={(e) => setPtsNewPts(Number(e.target.value) || 0)}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-[#412a56]">Valor en puntos</label>
                          <input
                            type="number"
                            min={0}
                            value={ptsNewValue}
                            onChange={(e) => setPtsNewValue(Number(e.target.value) || 0)}
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] bg-white px-3 text-sm tabular-nums"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={ptsBusy}
                          className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#412a56] px-4 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                        >
                          <Plus className="h-4 w-4 text-[#ffb5c0]" /> Agregar
                        </button>
                      </form>

                      <div className="rounded-3xl border border-[#e5dce9] bg-white p-5">
                        <h3 className="text-base font-bold text-[#412a56]">Servicios y puntos ({managerServices.length})</h3>
                        {managerServices.length === 0 ? (
                          <p className="mt-3 text-sm text-[#1d1822]/65">Aún no hay servicios registrados.</p>
                        ) : (
                          <div className="mt-3 divide-y divide-[#e5dce9]">
                            {managerServices.map((s) => (
                              <div key={s.id} className={`flex flex-wrap items-center justify-between gap-2 py-3 ${!s.isActive ? 'opacity-65' : ''}`}>
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <p className="text-sm font-bold text-[#412a56]">{s.name}</p>
                                    {!s.isActive && (
                                      <span className="rounded-md bg-[#ffb5c0]/50 px-2 py-0.5 text-[10px] font-bold text-[#412a56]">
                                        Oculto
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-[#1d1822]/65 tabular-nums">
                                    ${s.price.toFixed(2)} · {s.durationMinutes} min / aprox
                                  </p>
                                  <p className="text-xs font-semibold text-[#412a56]/70 tabular-nums">
                                    Vale {s.pointsValue ?? 0} pts · el paciente gana +{s.pointsAwarded} pts
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="rounded-xl bg-[#fff0f3] border border-[#ffb5c0] px-3 py-1 text-xs font-bold text-[#412a56] tabular-nums">
                                    +{s.pointsAwarded} pts
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setPtsEditing({ ...s })}
                                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#ffb5c0] bg-[#fff0f3] text-[#412a56] cursor-pointer"
                                    title="Editar servicio y puntos"
                                    aria-label={`Editar ${s.name}`}
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={ptsBusy}
                                    onClick={() => handlePtsToggleActive(s)}
                                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] cursor-pointer"
                                    title={s.isActive ? 'Ocultar a pacientes' : 'Mostrar a pacientes'}
                                    aria-label={s.isActive ? `Ocultar ${s.name}` : `Mostrar ${s.name}`}
                                  >
                                    {s.isActive ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={ptsBusy}
                                    onClick={() => handlePtsDelete(s)}
                                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5dce9] bg-white text-[#412a56] cursor-pointer"
                                    title="Eliminar servicio"
                                    aria-label={`Eliminar ${s.name}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <h3 className="text-base font-bold text-[#412a56]">Puntos que ganas por servicio</h3>
                      {services.length === 0 ? (
                        <div className="rounded-3xl border border-[#e5dce9] bg-[#f6f3f8] p-6 text-center text-sm text-[#1d1822]/65">
                          Aún no hay servicios publicados.
                        </div>
                      ) : (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {services.map((s) => (
                            <div
                              key={s.id}
                              className="flex flex-col justify-between rounded-3xl border border-[#e5dce9] bg-white p-5 shadow-sm"
                            >
                              <div>
                                <div className="flex items-start justify-between gap-2">
                                  <h4 className="text-base font-bold text-[#412a56] leading-snug">{s.name}</h4>
                                  <span className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-[#412a56] px-2.5 py-1 text-xs font-bold text-[#e290a5] tabular-nums">
                                    <Award className="h-3.5 w-3.5" />
                                    +{s.pointsAwarded} pts
                                  </span>
                                </div>
                                {s.description && (
                                  <p className="mt-2 text-xs text-[#1d1822]/70 line-clamp-2">{s.description}</p>
                                )}
                              </div>
                              <div className="mt-4 flex items-center justify-between border-t border-[#e5dce9] pt-3 text-xs font-semibold text-[#412a56]">
                                <span className="tabular-nums">
                                  {s.price > 0 ? `$${s.price.toFixed(2)}` : 'Valor por confirmar'}
                                </span>
                                <span className="text-[#e290a5]">Puntos VESO</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'eventos' && (
                <EventsView
                  events={events}
                  user={user}
                  onRequireLogin={() => setShowAuth(true)}
                  onRefresh={loadBootstrap}
                />
              )}

              {activeTab === 'membresias' && (
                <MembershipVipView
                  config={config}
                  user={user}
                  allUsers={allUsers}
                  collaborators={collaborators}
                  giftCards={giftCards}
                  plans={planRecords}
                  selectedPartner={selectedPartner}
                  onSelectPartner={setSelectedPartner}
                  onRequireLogin={() => setShowAuth(true)}
                  onRefreshData={() => loadProtectedData(user)}
                />
              )}

              {activeTab === 'colaboradores' && (
                <CollaboratorsView
                  user={user}
                  collaborators={collaborators}
                  onRefresh={() => {
                    loadBootstrap();
                    loadProtectedData(user);
                  }}
                />
              )}

              {(activeTab === 'reservaciones_citas' ||
                activeTab === 'agenda_pacientes' ||
                activeTab === 'reservas') &&
                user && (
                  <ReservationsUnifiedView
                    user={user}
                    config={config}
                    specialties={specialties}
                    services={services}
                    combos={combos}
                    bookings={bookings}
                    giftCards={giftCards}
                    allUsers={allUsers}
                    slotTick={slotTick}
                    initialTab={reservationsFocus?.tab}
                    initialPatientId={reservationsFocus?.patientId}
                    onRefreshData={() => loadProtectedData(user)}
                  />
                )}

              {activeTab === 'seguimiento' && user && (
                <TreatmentTrackingView
                  user={user}
                  config={config}
                  logs={treatmentLogs}
                  patients={patientsList}
                  onRefresh={() => loadProtectedData(user)}
                  onOpenReservations={(patientId, tab) => {
                    setReservationsFocus({ patientId, tab });
                    setActiveTab('reservas');
                  }}
                />
              )}

              {activeTab === 'metas' && user && isStaff && (
                <TeamGoalsAgendaView
                  user={user}
                  goals={goals}
                  agenda={staffAgenda}
                  staffUsers={staffList}
                  onRefresh={() => loadProtectedData(user)}
                />
              )}

              {activeTab === 'estadisticas' && user && isManager && (
                <StatsAdminView
                  user={user}
                  users={allUsers}
                  collaborators={collaborators}
                  onRefresh={() => loadProtectedData(user)}
                />
              )}

              {activeTab === 'usuarios' && user && isManager && (
                <UsersManagerView
                  currentUser={user}
                  users={allUsers}
                  collaborators={collaborators}
                  onRefresh={() => loadProtectedData(user)}
                />
              )}

              {activeTab === 'escaner_qr' && user && canUseQrScanner && (
                <CollaboratorScannerPage
                  embeddedUser={user}
                  iconUrl={config.collaboratorAppIconUrl || config.appIconUrl || '/pwa-192x192.png'}
                />
              )}

              {activeTab === 'notificaciones' && user && (
                <NotificationsView
                  user={user}
                  notifications={notifications}
                  presets={notifPresets}
                  allUsers={allUsers}
                  onRefresh={() => loadProtectedData(user)}
                />
              )}

              {activeTab === 'configuracion' && user && isManager && (
                <SettingsGearView
                  config={config}
                  specialties={specialties}
                  services={services}
                  combos={combos}
                  collaborators={collaborators}
                  onRefreshAll={() => {
                    loadBootstrap();
                    loadProtectedData(user);
                  }}
                />
              )}

              {activeTab === 'quienes' && <AboutContactView config={config} mode="quienes" />}
              {activeTab === 'contacto' && <AboutContactView config={config} mode="contacto" />}
              {activeTab === 'pagos' && <PaymentsInfoView config={config} />}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {/* Menú inferior de 5 ventanas SIEMPRE fijo y visible al hacer scroll */}
      <nav
        aria-label="Navegación inferior"
        className="fixed inset-x-0 bottom-0 z-40 grid w-full max-w-full grid-cols-5 items-center overflow-hidden border-t border-[#e5dce9] bg-white/95 px-1 pt-1.5 backdrop-blur-md pb-safe lg:left-64 lg:w-auto veso-glass-nav"
      >
        {/* Punto 13 del Word: el cuadro morado sigue a la ventana donde se hace clic. */}
        <button
          type="button"
          onClick={() => navigate('veso')}
          aria-current={activeTab === 'veso' ? 'page' : undefined}
          className={`mx-auto flex min-h-[48px] w-full max-w-[70px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[9.5px] sm:text-[10px] ${
            activeTab === 'veso'
              ? 'bg-[#412a56] font-bold text-white shadow-md veso-neu-cta'
              : 'font-semibold text-[#1d1822]/60'
          }`}
        >
          <Home className={`h-5 w-5 shrink-0 ${activeTab === 'veso' ? 'text-[#e290a5]' : ''}`} />
          <span className="max-w-full truncate">VESO</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('puntos')}
          aria-current={activeTab === 'puntos' ? 'page' : undefined}
          className={`mx-auto flex min-h-[48px] w-full max-w-[70px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[9.5px] sm:text-[10px] ${
            activeTab === 'puntos'
              ? 'bg-[#412a56] font-bold text-white shadow-md veso-neu-cta'
              : 'font-semibold text-[#1d1822]/60'
          }`}
        >
          <Award className={`h-5 w-5 shrink-0 ${activeTab === 'puntos' ? 'text-[#e290a5]' : ''}`} />
          <span className="max-w-full truncate">Puntos</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('eventos')}
          aria-current={activeTab === 'eventos' ? 'page' : undefined}
          className={`mx-auto flex min-h-[48px] w-full max-w-[70px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[9.5px] sm:text-[10px] ${
            activeTab === 'eventos'
              ? 'bg-[#412a56] font-bold text-white shadow-md veso-neu-cta'
              : 'font-semibold text-[#1d1822]/60'
          }`}
        >
          <Calendar className={`h-5 w-5 shrink-0 ${activeTab === 'eventos' ? 'text-[#e290a5]' : ''}`} />
          <span className="max-w-full truncate">Eventos</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('membresias')}
          aria-current={activeTab === 'membresias' ? 'page' : undefined}
          className={`mx-auto flex min-h-[48px] w-full max-w-[70px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[9.5px] sm:text-[10px] ${
            activeTab === 'membresias'
              ? 'bg-[#412a56] font-bold text-white shadow-md veso-neu-cta'
              : 'font-semibold text-[#1d1822]/60'
          }`}
        >
          <CreditCard className={`h-5 w-5 shrink-0 ${activeTab === 'membresias' ? 'text-[#e290a5]' : ''}`} />
          <span className="max-w-full truncate">Membresías</span>
        </button>

        <button
          type="button"
          onClick={() => navigate('notificaciones')}
          aria-current={activeTab === 'notificaciones' ? 'page' : undefined}
          className={`relative mx-auto flex min-h-[48px] w-full max-w-[70px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[9.5px] sm:text-[10px] ${
            activeTab === 'notificaciones'
              ? 'bg-[#412a56] font-bold text-white shadow-md veso-neu-cta'
              : 'font-semibold text-[#1d1822]/60'
          }`}
        >
          <Bell className={`h-5 w-5 shrink-0 ${activeTab === 'notificaciones' ? 'text-[#e290a5]' : ''}`} />
          <span className="max-w-full truncate px-0.5">Avisos</span>
          {unreadCount > 0 && (
            <span className="absolute right-2 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#e290a5] px-1 text-[9px] font-bold text-[#412a56] tabular-nums">
              {unreadCount}
            </span>
          )}
        </button>
      </nav>

      {/* Modal de tarjeta digital de la doctora / especialidad */}
      {modalSpecialty && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1822]/70 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setModalSpecialty(null)}
        >
          <div
            className="relative w-full max-w-lg rounded-3xl bg-white p-4 shadow-2xl veso-fade-in veso-glass-light"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setModalSpecialty(null)}
              className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-[#412a56] text-white cursor-pointer"
              aria-label="Cerrar tarjeta digital"
            >
              <X className="h-4 w-4" />
            </button>
            <DigitalCardPreview
              specialty={modalSpecialty}
              appIconUrl={config.appIconUrl}
              doctorPhotoUrl={config.doctorPhotoUrl || ''}
              canUpload={isManager}
              onUploadCardClick={() => {
                setModalSpecialty(null);
                navigate('configuracion');
              }}
              onBookClick={
                isManager
                  ? undefined
                  : () => {
                      setModalSpecialty(null);
                      navigate('reservaciones_citas');
                    }
              }
            />
          </div>
        </div>
      )}

      <ShareInstallModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        appTitle={config.appName}
        iconUrl={config.appIconUrl || '/pwa-192x192.png'}
      />

      {/* Aviso de pago del plan activo: se calcula al abrir la app, una vez por día. */}
      <PlanPaymentReminderModal plan={myActivePlan} />

      {/* Modal edición rápida de servicio y puntos desde pestaña Puntos */}
      {ptsEditing && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1d1822]/60 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <form onSubmit={handlePtsSaveEdit} className="w-full max-w-md space-y-3 rounded-3xl bg-white p-6 shadow-2xl veso-fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#412a56]">Editar servicio y puntos</h3>
              <button type="button" onClick={() => setPtsEditing(null)} className="text-[#412a56]" aria-label="Cerrar">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Nombre *</label>
              <input
                required
                value={ptsEditing.name}
                onChange={(e) => setPtsEditing({ ...ptsEditing, name: e.target.value })}
                className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Precio $</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={ptsEditing.price}
                  onChange={(e) => setPtsEditing({ ...ptsEditing, price: Number(e.target.value) || 0 })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Puntos que gana</label>
                <input
                  type="number"
                  min={0}
                  value={ptsEditing.pointsAwarded}
                  onChange={(e) => setPtsEditing({ ...ptsEditing, pointsAwarded: Number(e.target.value) || 0 })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Valor en puntos</label>
                <input
                  type="number"
                  min={0}
                  value={ptsEditing.pointsValue ?? 0}
                  onChange={(e) => setPtsEditing({ ...ptsEditing, pointsValue: Number(e.target.value) || 0 })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[#412a56]">Minutos / aprox</label>
                <input
                  type="number"
                  min={0}
                  value={ptsEditing.durationMinutes}
                  onChange={(e) => setPtsEditing({ ...ptsEditing, durationMinutes: Number(e.target.value) || 0 })}
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-[#e5dce9] px-3 text-sm tabular-nums"
                />
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#ffb5c0] bg-[#fff0f3] px-3 py-2 text-xs font-bold text-[#412a56]">
              <input
                type="checkbox"
                checked={ptsEditing.isActive}
                onChange={(e) => setPtsEditing({ ...ptsEditing, isActive: e.target.checked })}
                className="h-4 w-4 accent-[#412a56]"
              />
              Visible para los pacientes
            </label>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPtsEditing(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#e5dce9] text-sm font-semibold text-[#412a56] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={ptsBusy}
                className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#412a56] text-sm font-semibold text-white cursor-pointer"
              >
                <Save className="h-4 w-4 text-[#ffb5c0]" /> Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal obligatorio de cambio de contraseña temporal */}
      {user.mustChangePassword && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1d1822]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setForcedPwdError(null);
              if (forcedNewPwd.length < 6) {
                setForcedPwdError('La nueva contraseña debe tener al menos 6 caracteres.');
                return;
              }
              if (forcedNewPwd !== forcedConfirmPwd) {
                setForcedPwdError('Las contraseñas no coinciden.');
                return;
              }
              setForcedPwdBusy(true);
              try {
                const res = await apiRequest<{ user?: PublicUser }>('/api/auth/update-password', {
                  method: 'POST',
                  body: JSON.stringify({ newPassword: forcedNewPwd }),
                });
                if (res?.user) {
                  setUser(res.user);
                } else {
                  setUser({ ...user, mustChangePassword: false });
                }
                setForcedNewPwd('');
                setForcedConfirmPwd('');
                setToast({
                  title: 'Contraseña actualizada',
                  body: 'Ya puedes usar VESO Integral con tu nueva contraseña.',
                });
                window.setTimeout(() => setToast(null), 4000);
              } catch (err) {
                setForcedPwdError(err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.');
              } finally {
                setForcedPwdBusy(false);
              }
            }}
            className="w-full max-w-sm space-y-4 rounded-3xl border border-[#ffb5c0] bg-white p-6 shadow-2xl veso-fade-in"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#412a56] text-[#ffb5c0]">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#412a56]">Cambia tu contraseña</h3>
                <p className="text-xs text-[#1d1822]/70">Paso obligatorio para continuar</p>
              </div>
            </div>
            <p className="text-xs text-[#1d1822]/80">
              Ingresaste con una clave temporal de <strong>un solo uso</strong>. Crea tu contraseña personal definitiva (mínimo 6 caracteres) para continuar y desactivar la clave temporal.
            </p>
            {forcedPwdError && (
              <div className="rounded-xl border border-[#e290a5] bg-[#fff0f3] px-3 py-2 text-xs font-semibold text-[#412a56]">
                {forcedPwdError}
              </div>
            )}
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Nueva contraseña</label>
              <PasswordInput
                required
                minLength={6}
                value={forcedNewPwd}
                onChange={(e) => setForcedNewPwd(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                wrapperClassName="mt-1"
                className="w-full min-h-[44px] rounded-xl border border-[#e5dce9] pl-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#412a56]">Confirmar nueva contraseña</label>
              <PasswordInput
                required
                minLength={6}
                value={forcedConfirmPwd}
                onChange={(e) => setForcedConfirmPwd(e.target.value)}
                placeholder="Repite la nueva contraseña"
                wrapperClassName="mt-1"
                className="w-full min-h-[44px] rounded-xl border border-[#e5dce9] pl-3 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={forcedPwdBusy}
              className="w-full min-h-[46px] rounded-xl bg-[#412a56] text-sm font-semibold text-white hover:bg-[#352147] disabled:opacity-60 cursor-pointer"
            >
              {forcedPwdBusy ? 'Guardando…' : 'Guardar nueva contraseña'}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full min-h-[40px] rounded-xl border border-[#e5dce9] text-xs font-semibold text-[#412a56] cursor-pointer"
            >
              Cerrar sesión
            </button>
          </form>
        </div>
      )}

      {/* Modal de login / registro */}
      {showAuth && (
        <AuthModal
          config={config}
          registrationFields={registrationFields}
          initialMode={authMode}
          onClose={() => setShowAuth(false)}
          onSuccess={(loggedUser) => {
            setUser(loggedUser);
            setShowAuth(false);
            loadProtectedData(loggedUser);
          }}
        />
      )}
    </div>
  );
}
