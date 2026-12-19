import React, { useState, useEffect, Suspense } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmProvider } from './context/ConfirmContext';
import { LoadingIndicator } from './components/LoadingIndicator';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { useRealtimeSync } from './utils/realtimeSync';
import { clearAuthToken, saveAuthToken } from './utils/authFetch';

// Structurally optimize initial bundle by lazy loading top-level views on demand
const Login = lazyWithRetry(() => import('./components/Login'));
const Dashboard = lazyWithRetry(() => import('./components/Dashboard'));
const PublicQrVerifyViewer = lazyWithRetry(() => 
  import('./components/views/PublicQrVerifyViewer').then(m => ({ default: m.PublicQrVerifyViewer }))
);
const PublicSurveyViewer = lazyWithRetry(() => 
  import('./components/views/PublicSurveyViewer').then(m => ({ default: m.PublicSurveyViewer }))
);
const PublicDisasterAnnouncementPortal = lazyWithRetry(() => 
  import('./components/views/disaster/PublicDisasterAnnouncementPortal').then(m => ({ default: m.PublicDisasterAnnouncementPortal }))
);

export type ThemeMode = 'light' | 'dark' | 'auto';

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [user, setUser] = useState<any>(null);
  const [systemFlash, setSystemFlash] = useState<{ title: string; message: string; type: 'warning' | 'info' } | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    return (localStorage.getItem('theme') as ThemeMode) || 'auto';
  });

  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const hash = typeof window !== 'undefined' ? window.location.hash : '';
  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();

  const isPublicQrVerify = 
    pathname.startsWith('/qr/') ||
    pathname.startsWith('/verify') ||
    pathname.startsWith('/public/verify') ||
    hash.includes('/qr/') ||
    hash.includes('/verify') ||
    searchParams.has('slug') ||
    searchParams.has('qr') ||
    searchParams.get('view') === 'verify' ||
    searchParams.get('view') === 'qr_verify';

  const isPublicSurvey = 
    pathname.startsWith('/survey/') ||
    pathname.startsWith('/public/survey/') ||
    pathname.startsWith('/view/survey/') ||
    hash.includes('/survey/') ||
    searchParams.has('surveyId') ||
    searchParams.has('survey') ||
    (searchParams.has('id') && (searchParams.get('view') === 'survey' || searchParams.get('view') === 'public_survey')) ||
    searchParams.get('view') === 'survey' ||
    searchParams.get('view') === 'public_survey';

  const isPublicDisasterAnnouncement = 
    pathname.startsWith('/announcement') ||
    pathname.startsWith('/disaster-announcement') ||
    pathname.startsWith('/portal/announcement') ||
    hash.includes('/announcement') ||
    searchParams.get('portal') === 'disaster_announcement' ||
    searchParams.get('view') === 'disaster_announcement';

  useEffect(() => {
    const verifyInitialSession = async () => {
      if (isPublicQrVerify || isPublicSurvey || isPublicDisasterAnnouncement) {
        setIsCheckingAuth(false);
        return;
      }

      const savedLocal = localStorage.getItem('edms_user_data');
      const savedSession = sessionStorage.getItem('edms_user_data');
      const hadCachedUser = Boolean(savedLocal || savedSession);

      const attemptVerify = async (attempt = 0): Promise<void> => {
        try {
          const res = await fetch('/api/auth/session', {
            method: 'GET',
            credentials: 'include',
            cache: 'no-store',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.authenticated && data?.user) {
              if (data.token) saveAuthToken(data.token);
              setUser(data.user);
              setIsLoggedIn(true);
              if (savedLocal) {
                localStorage.setItem('edms_user_data', JSON.stringify(data.user));
              } else {
                sessionStorage.setItem('edms_user_data', JSON.stringify(data.user));
              }
              return;
            }
          }

          if (res.status === 401 || !res.ok) {
            localStorage.removeItem('edms_user_data');
            sessionStorage.removeItem('edms_user_data');
            clearAuthToken();
            setUser(null);
            setIsLoggedIn(false);
            if (hadCachedUser) {
              setSystemFlash({
                title: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
                message: 'เซสชันความปลอดภัยเดิมหมดอายุหรือไม่สมบูรณ์ ระบบได้รีเซ็ตเซสชันเพื่อให้สิทธิ์ผู้ดูแลระบบทำงานอัตโนมัติทุกเมนูหลังเข้าสู่ระบบ',
                type: 'warning',
              });
            }
          }
        } catch {
          if (attempt < 1) {
            await new Promise((r) => setTimeout(r, 600));
            return attemptVerify(attempt + 1);
          }
          localStorage.removeItem('edms_user_data');
          sessionStorage.removeItem('edms_user_data');
          clearAuthToken();
          setUser(null);
          setIsLoggedIn(false);
        }
      };

      await attemptVerify();
      setIsCheckingAuth(false);
    };

    verifyInitialSession();
    
    // Fetch global settings for Favicon & Title with auto-retry and cached fallback
    const fetchGlobalSettings = async (retryCount = 0) => {
      try {
        const res = await fetch('/api/settings');
        if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
          const data = await res.json();
          localStorage.setItem('moi_settings', JSON.stringify(data));
          if (data.logoUrl) {
            localStorage.setItem('moi_logo', data.logoUrl);
            localStorage.setItem('moi_schoolLogo', data.logoUrl);
          }
          if (data.garuda15Url) {
            localStorage.setItem('moi_garuda15', data.garuda15Url);
            localStorage.setItem('moi_garudaCustom', data.garuda15Url);
          }
          if (data.garuda30Url) {
            localStorage.setItem('moi_garuda30', data.garuda30Url);
            if (!data.garuda15Url) localStorage.setItem('moi_garudaCustom', data.garuda30Url);
          }
          if (data.orgName) {
            document.title = `${data.orgName} - ระบบสารบรรณอิเล็กทรอนิกส์`;
          }
          if (data.faviconUrl) {
            let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
            if (!link) {
              link = document.createElement('link');
              link.rel = 'icon';
              document.head.appendChild(link);
            }
            link.href = data.faviconUrl;
          }
        }
      } catch (err) {
        // Attempt retry if dev server is warming up
        if (retryCount < 3) {
          setTimeout(() => fetchGlobalSettings(retryCount + 1), (retryCount + 1) * 1000);
        } else {
          // Graceful fallback to local cache
          try {
            const cached = localStorage.getItem('moi_settings');
            if (cached) {
              const data = JSON.parse(cached);
              if (data.orgName) document.title = `${data.orgName} - ระบบสารบรรณอิเล็กทรอนิกส์`;
            }
          } catch (_) {}
        }
      }
    };
    fetchGlobalSettings();
  }, []);

  const [isSystemDark, setIsSystemDark] = useState(() => {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (_) {
      return false;
    }
  });

  useEffect(() => {
    try {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = (e: MediaQueryListEvent | MediaQueryList) => {
        setIsSystemDark(e.matches);
      };
      
      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', handleChange);
        return () => mediaQuery.removeEventListener('change', handleChange);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(handleChange);
        return () => mediaQuery.removeListener(handleChange);
      }
    } catch (err) {
      console.error('Failed to bind media query listener:', err);
    }
  }, []);

  const handleSetTheme = async (newTheme: ThemeMode) => {
    setTheme(newTheme);
    localStorage.setItem('theme', newTheme);
  };

  const isActualDark = theme === 'dark' || (theme === 'auto' && isSystemDark);

  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove('light', 'dark');
    if (isActualDark) {
      root.classList.add('dark');
    } else {
      root.classList.add('light');
    }
    localStorage.setItem('theme', theme);
  }, [theme, isActualDark]);

  // Listen for admin force logout and instant flash messages
  useRealtimeSync(['FORCE_LOGOUT', 'USER_FLASH_MESSAGE'], (data) => {
    if (!user) return;
    const currentId = String(user.id || user.username).toLowerCase();
    const targetId = String(data?.userId || data?.username || '').toLowerCase();

    if (data?.type === 'FORCE_LOGOUT' || data?.reason) {
      if (!targetId || targetId === currentId) {
        setSystemFlash({
          title: 'แจ้งเตือนจากระบบ',
          message: data.reason || 'ผู้ดูแลระบบได้สิ้นสุดเซสชันการทำงานของคุณ',
          type: 'warning'
        });
        handleLogout();
      }
    } else if (data?.type === 'USER_FLASH_MESSAGE' || data?.message) {
      if (!targetId || targetId === currentId) {
        setSystemFlash({
          title: `ข้อความแจ้งเตือนด่วนจาก ${data.senderName || 'ผู้ดูแลระบบ'}`,
          message: data.message,
          type: 'info'
        });
      }
    }
  });

  // Clean presence session on browser tab close
  useEffect(() => {
    if (!isLoggedIn || !user) return;

    const handleBeforeUnload = () => {
      try {
        const payload = JSON.stringify({
          action: 'logout',
          userId: user.id || user.username,
          username: user.username
        });
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/user-presence', new Blob([payload], { type: 'application/json' }));
        }
      } catch (_) {}
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isLoggedIn, user]);

  const handleLogout = async () => {
    if (user) {
      try {
        await fetch('/api/user-presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'logout',
            userId: user.id || user.username,
            username: user.username
          })
        });
      } catch (_) {}
    }
    try {
      await fetch('/api/logout', { method: 'POST', credentials: 'include' });
    } catch (_) {}
    localStorage.removeItem('edms_user_data');
    sessionStorage.removeItem('edms_user_data');
    clearAuthToken();
    setUser(null);
    setIsLoggedIn(false);
  };

  const Loading = () => <LoadingIndicator message="กำลังเริ่มต้นระบบสารบรรณ..." />;

  if (isPublicQrVerify) {
    return (
      <ErrorBoundary fallbackTitle="เกิดข้อผิดพลาดในการแสดงผลหน้าตรวจสอบ QR Code">
        <Suspense fallback={<LoadingIndicator message="กำลังโหลดระบบตรวจสอบ QR Code..." />}>
          <PublicQrVerifyViewer />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (isPublicSurvey) {
    return (
      <ErrorBoundary fallbackTitle="เกิดข้อผิดพลาดในการแสดงผลหน้าแบบสำรวจ">
        <Suspense fallback={<LoadingIndicator message="กำลังโหลดแบบสำรวจประเมินผล..." />}>
          <PublicSurveyViewer />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (isPublicDisasterAnnouncement) {
    return (
      <ErrorBoundary fallbackTitle="เกิดข้อผิดพลาดในการแสดงผลหน้าประกาศเขตภัยพิบัติ">
        <Suspense fallback={<LoadingIndicator message="กำลังเปิดระบบประกาศเขตพื้นที่ประสบสาธารณภัย..." />}>
          <PublicDisasterAnnouncementPortal />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (isCheckingAuth) {
    return <LoadingIndicator message="กำลังตรวจสอบความปลอดภัยและสิทธิ์การเข้าใช้งาน..." />;
  }

  const flashBanner = systemFlash ? (
    <div className="fixed top-4 right-4 z-[99999] max-w-md w-[calc(100%-2rem)] bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-xl shadow-2xl p-4 flex items-start justify-between gap-3 animate-fade-in">
      <div className="space-y-1 min-w-0">
        <div className={`text-xs font-semibold ${systemFlash.type === 'warning' ? 'text-amber-500' : 'text-[var(--text-primary)]'}`}>
          {systemFlash.title}
        </div>
        <div className="text-xs text-[var(--text-secondary)] whitespace-pre-line leading-relaxed">
          {systemFlash.message}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setSystemFlash(null)}
        className="px-2 py-1 text-xs rounded-md border border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] shrink-0 cursor-pointer"
      >
        ปิด
      </button>
    </div>
  ) : null;

  if (isLoggedIn) {
    return (
      <ErrorBoundary fallbackTitle="เกิดข้อผิดพลาดในการโหลดหน้าจอการทำงาน">
        <ConfirmProvider>
          {flashBanner}
          <Suspense fallback={<LoadingIndicator message="กำลังเตรียมหน้าจอการทำงานหลัก..." />}>
            <Dashboard onLogout={handleLogout} theme={theme} setTheme={handleSetTheme} user={user} isSystemDark={isSystemDark} />
          </Suspense>
        </ConfirmProvider>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary fallbackTitle="เกิดข้อผิดพลาดในหน้าต่างเข้าสู่ระบบ">
      <ConfirmProvider>
        {flashBanner}
        <Suspense fallback={<LoadingIndicator message="กำลังเปิดหน้าต่างเข้าสู่ระบบ..." />}>
          <Login onLogin={(u, rememberMe) => {
            setUser(u);
            setIsLoggedIn(true);
            if (rememberMe) {
              localStorage.setItem('edms_user_data', JSON.stringify(u));
              sessionStorage.removeItem('edms_user_data');
            } else {
              sessionStorage.setItem('edms_user_data', JSON.stringify(u));
              localStorage.removeItem('edms_user_data');
            }
          }} />
        </Suspense>
      </ConfirmProvider>
    </ErrorBoundary>
  );
}
