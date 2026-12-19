import React, { useEffect, useState, useRef } from 'react';
import { RefreshCw, X, GitBranch, AlertTriangle, Sparkles } from 'lucide-react';
import { getAuthToken } from '../utils/authFetch';

interface SmartUpdateBannerProps {
  onOpenSmartUpdate?: () => void;
  canManage?: boolean;
}

interface ClientVersionPayload {
  ok?: boolean;
  currentVersion?: string;
  latestVersion?: string;
  releaseId?: string;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  github?: {
    enabled?: boolean;
    hasPendingUpdate?: boolean;
    repo?: string;
    branch?: string;
    shortSha?: string | null;
    commitMessage?: string;
    releaseTag?: string | null;
  };
}

export default function SmartUpdateBanner({ onOpenSmartUpdate, canManage = false }: SmartUpdateBannerProps) {
  const initialVersionRef = useRef<string | null>(null);
  const [banner, setBanner] = useState<{
    kind: 'maintenance' | 'version' | 'github';
    title: string;
    message: string;
    key: string;
  } | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<string[]>(() => {
    try {
      const saved = sessionStorage.getItem('su_dismissed_keys');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const dismiss = (key: string) => {
    setDismissedKeys((prev) => {
      const next = Array.from(new Set([...prev, key]));
      try {
        sessionStorage.setItem('su_dismissed_keys', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setBanner(null);
  };

  useEffect(() => {
    let mounted = true;

    const poll = async () => {
      try {
        const token = getAuthToken();
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch('/api/smart-update/client-version', {
          cache: 'no-store',
          credentials: 'include',
          headers,
        });
        if (!res.ok || !mounted) return;
        const data = (await res.json()) as ClientVersionPayload;
        if (!data || !data.ok) return;

        if (!initialVersionRef.current && data.currentVersion) {
          initialVersionRef.current = data.currentVersion;
        }

        if (data.maintenanceMode) {
          setBanner({
            kind: 'maintenance',
            key: 'maintenance',
            title: 'กำลังบำรุงรักษา / อัปเดตระบบ',
            message: data.maintenanceMessage || 'ระบบกำลังปรับปรุงเวอร์ชันใหม่ กรุณารอสักครู่',
          });
          return;
        }

        if (
          canManage &&
          data.github?.enabled &&
          data.github?.hasPendingUpdate &&
          data.github.shortSha
        ) {
          const ghKey = `gh:${data.github.shortSha}`;
          if (!dismissedKeys.includes(ghKey)) {
            const refLabel = data.github.releaseTag
              ? `${data.github.releaseTag} · ${data.github.shortSha}`
              : data.github.shortSha;
            setBanner({
              kind: 'github',
              key: ghKey,
              title: 'พบอัปเดตใหม่บน GitHub',
              message: `${data.github.repo || 'GitHub'} (${refLabel})${
                data.github.commitMessage ? ` — ${data.github.commitMessage.slice(0, 60)}` : ''
              }`,
            });
            return;
          }
        }

        if (
          data.currentVersion &&
          initialVersionRef.current &&
          data.currentVersion !== initialVersionRef.current
        ) {
          const verKey = `ver:${data.currentVersion}`;
          if (!dismissedKeys.includes(verKey)) {
            setBanner({
              kind: 'version',
              key: verKey,
              title: 'พบเวอร์ชันใหม่ของระบบ',
              message: `เวอร์ชัน v${data.currentVersion} พร้อมใช้งานแล้ว กรุณารีโหลดหน้าเว็บ`,
            });
            return;
          }
        }

        if (mounted) {
          setBanner((prev) => (prev?.kind === 'maintenance' ? null : prev));
        }
      } catch {
        // silent poll failure
      }
    };

    poll();
    const timer = window.setInterval(poll, 30_000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [canManage, dismissedKeys]);

  if (!banner) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[90] max-w-sm w-[calc(100vw-2rem)] rounded-lg border border-[var(--border-light)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-lg p-3.5 flex items-start gap-3"
    >
      <div className="mt-0.5 shrink-0 p-1.5 rounded-md border border-[var(--border-light)] bg-[var(--bg-elevated)]">
        {banner.kind === 'maintenance' ? (
          <AlertTriangle className="w-4 h-4 text-amber-500" />
        ) : banner.kind === 'github' ? (
          <GitBranch className="w-4 h-4 text-[var(--text-primary)]" />
        ) : (
          <Sparkles className="w-4 h-4 text-[var(--text-primary)]" />
        )}
      </div>

      <div className="flex-1 min-w-0">
        <div className="text-xs font-semibold tracking-tight">{banner.title}</div>
        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed break-words">
          {banner.message}
        </div>
        {banner.kind !== 'maintenance' && (
          <div className="flex items-center gap-2 mt-2.5">
            {banner.kind === 'github' && onOpenSmartUpdate ? (
              <button
                type="button"
                onClick={() => {
                  onOpenSmartUpdate();
                  dismiss(banner.key);
                }}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 transition-opacity cursor-pointer"
              >
                เปิดศูนย์อัปเดต
              </button>
            ) : (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 transition-opacity cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                โหลดใหม่
              </button>
            )}
            <button
              type="button"
              onClick={() => dismiss(banner.key)}
              className="px-2 py-1 rounded-md text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] transition-colors"
            >
              ไว้ทีหลัง
            </button>
          </div>
        )}
      </div>

      {banner.kind !== 'maintenance' && (
        <button
          type="button"
          onClick={() => dismiss(banner.key)}
          aria-label="ปิดการแจ้งเตือน"
          className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
