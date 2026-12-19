import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  RefreshCw,
  GitBranch,
  ShieldCheck,
  Database,
  FolderCog,
  Upload,
  History,
  Settings2,
  CheckCircle2,
  AlertTriangle,
  Lock,
  FileDiff,
  Download,
  RotateCcw,
  Save,
  Unlink,
  Search,
  Check,
  X,
  ArrowRight,
  Terminal,
  Package,
  GitCommit,
  Zap,
  DownloadCloud,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import { Button, Card, KpiCard, SectionHeader, Input, Select, EmptyState, DataTable, Th, Td } from '../ui';
import { authFetch, refreshAuthSession, saveAuthToken } from '../../utils/authFetch';
import { useConfirm } from '../../context/ConfirmContext';

type SubTab = 'overview' | 'github' | 'manifests' | 'workspace' | 'migrations' | 'policy';

interface SmartUpdateViewProps {
  user?: any;
}

const CATEGORY_META: Record<string, { label: string; badge: string; tone: string }> = {
  A_STATIC_NO_BUILD: { label: 'A · Static', badge: 'ไม่ต้อง Build', tone: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10' },
  B_PARTIAL_BUILD: { label: 'B · Frontend', badge: 'Vite Build', tone: 'text-sky-600 dark:text-sky-400 border-sky-500/30 bg-sky-500/10' },
  C_RUNTIME_PLUGIN: { label: 'C · Plugin', badge: 'Runtime', tone: 'text-violet-600 dark:text-violet-400 border-violet-500/30 bg-violet-500/10' },
  D_CORE_WORKER: { label: 'D · Core', badge: 'Restart', tone: 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10' },
  E_CONFIG_RELOAD: { label: 'E · Config', badge: 'Hot Reload', tone: 'text-[var(--text-primary)] border-[var(--border-light)] bg-[var(--bg-elevated)]' },
  F_PROTECTED: { label: 'F · Protected', badge: 'ป้องกันแก้ไข', tone: 'text-rose-600 dark:text-rose-400 border-rose-500/30 bg-rose-500/10' },
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUptime(sec: number): string {
  if (!sec || sec < 60) return `${sec || 0}s`;
  const m = Math.floor(sec / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  return `${m}m`;
}

function formatCommitDate(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' });
}

interface SplitDiffRow {
  kind: 'hunk' | 'pair';
  text?: string;
  left?: any | null;
  right?: any | null;
}

function buildSplitDiffRows(lines: any[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === 'hunk') {
      rows.push({ kind: 'hunk', text: cur.text });
      i++;
      continue;
    }
    if (cur.type === 'context') {
      rows.push({ kind: 'pair', left: cur, right: cur });
      i++;
      continue;
    }
    const dels: any[] = [];
    const adds: any[] = [];
    while (i < lines.length && lines[i].type === 'del') {
      dels.push(lines[i]);
      i++;
    }
    while (i < lines.length && lines[i].type === 'add') {
      adds.push(lines[i]);
      i++;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({ kind: 'pair', left: dels[k] || null, right: adds[k] || null });
    }
  }
  return rows;
}

export default function SmartUpdateView({ user }: SmartUpdateViewProps) {
  const { confirm } = useConfirm();
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [progress, setProgress] = useState<any>(null);
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [reauthUsername, setReauthUsername] = useState<string>(user?.username || 'admin');
  const [reauthPassword, setReauthPassword] = useState<string>('');
  const [reauthBusy, setReauthBusy] = useState<boolean>(false);
  const [reauthError, setReauthError] = useState<string | null>(null);

  // GitHub state
  const [ghRepo, setGhRepo] = useState('');
  const [ghBranch, setGhBranch] = useState('main');
  const [ghSourceMode, setGhSourceMode] = useState<'branch' | 'release'>('branch');
  const [ghReleaseTag, setGhReleaseTag] = useState('');
  const [ghSubPath, setGhSubPath] = useState('');
  const [ghToken, setGhToken] = useState('');
  const [ghIncludeCore, setGhIncludeCore] = useState(false);
  const [ghAutoBuild, setGhAutoBuild] = useState(true);
  const [ghReposList, setGhReposList] = useState<any[]>([]);
  const [ghPreview, setGhPreview] = useState<any>(null);
  const [selectedGhPaths, setSelectedGhPaths] = useState<string[]>([]);
  const [ghCommits, setGhCommits] = useState<any[]>([]);
  const [ghCommitsLoading, setGhCommitsLoading] = useState(false);
  const [ghCommitsError, setGhCommitsError] = useState<string | null>(null);
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null);
  const [trackerDismissed, setTrackerDismissed] = useState(false);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [diffModal, setDiffModal] = useState<any>(null);
  const [diffViewMode, setDiffViewMode] = useState<'unified' | 'split'>('unified');
  const ghPreviewRef = useRef<HTMLDivElement | null>(null);
  const lastSeenJobIdRef = useRef<string | null>(null);

  // Manifest state
  const [manifestVersion, setManifestVersion] = useState('');
  const [manifestScope, setManifestScope] = useState<'all' | 'frontend' | 'static' | 'core' | 'config'>('all');
  const [manifestDesc, setManifestDesc] = useState('');
  const [verifyReport, setVerifyReport] = useState<any>(null);

  // Workspace & Upload state
  const [workspaceFiles, setWorkspaceFiles] = useState<any[]>([]);
  const [workspaceSearch, setWorkspaceSearch] = useState('');
  const [activeFile, setActiveFile] = useState<{ path: string; content: string; category: string; editable: boolean; sha256?: string } | null>(null);
  const [editorDraft, setEditorDraft] = useState('');
  const [uploadPreview, setUploadPreview] = useState<any>(null);

  // Policy & Logs state
  const [policyDraft, setPolicyDraft] = useState<any>(null);
  const [logFilter, setLogFilter] = useState<'all' | 'update' | 'deployment' | 'security' | 'error'>('all');

  const notify = (type: 'success' | 'error' | 'info', text: string) => {
    setNotice({ type, text });
  };

  const fetchStatus = useCallback(async (clearNotice = true) => {
    setLoading(true);
    try {
      let res = await authFetch('/api/smart-update/status', { cache: 'no-store' });
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) {
          res = await authFetch('/api/smart-update/status', { cache: 'no-store' });
        }
      }
      const data = await res.json();
      if (res.status === 401) {
        setAuthRequired(true);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        notify('error', data?.error || 'ไม่สามารถโหลดสถานะ Smart Update Engine ได้');
        setLoading(false);
        return;
      }
      setAuthRequired(false);
      if (clearNotice) setNotice(null);
      setStatus(data);
      setProgress(data.progress || null);
      if (data.github) {
        setGhRepo((prev) => prev || data.github.repo || '');
        setGhBranch(data.github.branch || 'main');
        setGhSourceMode(data.github.sourceMode || 'branch');
        setGhReleaseTag(data.github.releaseTag || '');
        setGhSubPath(data.github.subPath || '');
        setGhIncludeCore(Boolean(data.github.includeCore));
      }
      setManifestVersion((prev) => prev || data.currentVersion || '3.0.0');
      setPolicyDraft(data.policy || null);
    } catch {
      notify('error', 'ไม่สามารถเชื่อมต่อกับ Smart Update Engine API ได้');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchWorkspaceTree = useCallback(async () => {
    try {
      const res = await authFetch('/api/smart-update/files/tree');
      const data = await res.json();
      if (res.ok && Array.isArray(data.files)) setWorkspaceFiles(data.files);
    } catch {
      // ignore
    }
  }, []);

  const fetchLatestGhPreview = useCallback(async () => {
    try {
      const res = await authFetch('/api/smart-update/github/stage/latest');
      const data = await res.json();
      if (res.ok && data.preview) {
        setGhPreview(data.preview);
        setSelectedGhPaths(data.preview.items?.filter((i: any) => i.category !== 'D_CORE_WORKER').map((i: any) => i.path) || []);
      }
    } catch {
      // ignore
    }
  }, []);

  const safeReadJson = async (res: Response): Promise<{ data: any; isHtml: boolean }> => {
    const rawText = await res.text();
    const trimmed = rawText.trim();
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const looksHtml = contentType.includes('text/html') || trimmed.startsWith('<!') || trimmed.startsWith('<html');
    if (!trimmed) return { data: null, isHtml: false };
    if (looksHtml) return { data: null, isHtml: true };
    try {
      return { data: JSON.parse(trimmed), isHtml: false };
    } catch {
      return { data: null, isHtml: false };
    }
  };

  const fetchGhCommits = useCallback(async (branchOverride?: string) => {
    setGhCommitsLoading(true);
    setGhCommitsError(null);
    const params = new URLSearchParams({ limit: '20' });
    if (branchOverride && branchOverride.trim()) {
      params.set('branch', branchOverride.trim());
    }
    const url = `/api/smart-update/github/commits?${params.toString()}`;

    const attemptFetch = async (): Promise<Response> => {
      let res = await authFetch(url, { cache: 'no-store' });
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) {
          res = await authFetch(url, { cache: 'no-store' });
        }
      }
      return res;
    };

    try {
      let res: Response;
      try {
        res = await attemptFetch();
      } catch {
        // Retry once on transient network/restart blip
        await new Promise((r) => setTimeout(r, 450));
        res = await attemptFetch();
      }

      const { data, isHtml } = await safeReadJson(res);
      if (res.status === 401) {
        setAuthRequired(true);
        setGhCommitsError('เซสชันผู้ดูแลระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
        return;
      }
      if (isHtml) {
        setGhCommitsError(
          `เซิร์ฟเวอร์ตอบกลับเป็นหน้าเว็บแทนข้อมูล API (HTTP ${res.status}) — หากเพิ่งอัปเดตระบบ กรุณารีสตาร์ท Node.js Server แล้วกดรีเฟรชรายการอีกครั้ง`
        );
        return;
      }
      if (res.ok && data) {
        setGhCommits(Array.isArray(data.commits) ? data.commits : []);
      } else {
        setGhCommitsError(
          data?.message ||
            data?.error ||
            `ไม่สามารถดึงรายการ Commit จาก GitHub ได้ (HTTP ${res.status})`
        );
      }
    } catch (err: any) {
      const detail = err?.message ? ` (${err.message})` : '';
      setGhCommitsError(`ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อดึงรายการ Commit ได้${detail}`);
    } finally {
      setGhCommitsLoading(false);
    }
  }, []);

  const handleInlineReauth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reauthUsername.trim() || !reauthPassword) {
      setReauthError('กรุณากรอกชื่อผู้ใช้และรหัสผ่านผู้ดูแลระบบ');
      return;
    }
    setReauthBusy(true);
    setReauthError(null);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username: reauthUsername.trim(), password: reauthPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data?.token) {
        setReauthError(data?.message || data?.error || 'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง');
        return;
      }
      saveAuthToken(data.token, true);
      setReauthPassword('');
      setAuthRequired(false);
      await fetchStatus();
      await fetchLatestGhPreview();
      notify('success', 'ยืนยันตัวตนผู้ดูแลระบบสำเร็จ');
    } catch {
      setReauthError('ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อยืนยันตัวตนได้');
    } finally {
      setReauthBusy(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    fetchLatestGhPreview();
  }, [fetchStatus, fetchLatestGhPreview]);

  useEffect(() => {
    if (subTab === 'workspace' && workspaceFiles.length === 0 && !authRequired) {
      fetchWorkspaceTree();
    }
  }, [subTab, workspaceFiles.length, authRequired, fetchWorkspaceTree]);

  useEffect(() => {
    if (subTab === 'github' && status?.github?.enabled && !authRequired) {
      void fetchGhCommits(status.github.branch);
    }
  }, [subTab, status?.github?.enabled, status?.github?.branch, authRequired, fetchGhCommits]);

  // Live SSE progress stream (relies on HttpOnly partitioned edms_session cookie)
  useEffect(() => {
    if (authRequired) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/smart-update/progress/stream', { withCredentials: true });
      es.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data);
          setProgress(parsed);
          if (parsed?.jobId && parsed.jobId !== lastSeenJobIdRef.current) {
            lastSeenJobIdRef.current = parsed.jobId;
            setTrackerDismissed(false);
            setExpandedStepId(null);
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
    return () => {
      es?.close();
    };
  }, [authRequired]);

  const handleCheckUpdates = async () => {
    setBusyAction('check');
    try {
      const res = await authFetch('/api/smart-update/check', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        notify(
          data.hasUpdates ? 'info' : 'success',
          data.hasUpdates
            ? `พบไฟล์เปลี่ยนแปลง ${data.changedFilesCount} ไฟล์ (Release ${data.manifest?.release_id})`
            : `ระบบตรงกับ Manifest ล่าสุดแล้ว (v${data.currentVersion})`
        );
        await fetchStatus(false);
      } else {
        notify('error', data?.error || 'ตรวจสอบอัปเดตไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateManifest = async () => {
    setBusyAction('manifest-gen');
    try {
      const res = await authFetch('/api/smart-update/manifest/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: manifestVersion || status?.currentVersion || '3.0.0',
          scope: manifestScope,
          description: manifestDesc || 'Signed workspace release manifest',
        }),
      });
      const data = await res.json();
      if (res.ok) {
        notify('success', `สร้าง Signed Manifest สำเร็จ (${data.manifest?.release_id}, ${data.filesCount} ไฟล์)`);
        setManifestDesc('');
        await fetchStatus(false);
      } else {
        notify('error', data?.error || 'สร้าง Manifest ไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyManifest = async (releaseId?: string) => {
    setBusyAction('manifest-verify');
    try {
      const res = await authFetch('/api/smart-update/manifest/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ releaseId, verifyDisk: true }),
      });
      const data = await res.json();
      if (res.ok) {
        setVerifyReport({ releaseId: data.releaseId, ...data.report });
        notify(data.report?.valid ? 'success' : 'error', data.report?.valid ? 'ลายเซ็นดิจิทัลและ SHA-256 ของไฟล์ทั้งหมดถูกต้อง' : 'พบความไม่สอดคล้องของไฟล์หรือลายเซ็น');
      } else {
        notify('error', data?.error || 'ตรวจสอบ Manifest ไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleListGhRepos = async () => {
    setBusyAction('gh-repos');
    try {
      const res = await authFetch('/api/smart-update/github/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: ghToken || undefined }),
      });
      const data = await res.json();
      if (res.ok) {
        setGhReposList(data.repos || []);
        notify('success', data.message || `พบ ${data.totalCount} repositories`);
      } else {
        notify('error', data?.message || data?.error || 'ไม่สามารถดึงรายการ Repository ได้');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectAndUseRepo = async (repoItem: any) => {
    const targetFullName = String(repoItem?.fullName || '').trim();
    const targetBranch = String(repoItem?.defaultBranch || 'main').trim();
    if (!targetFullName) return;

    setGhRepo(targetFullName);
    setGhBranch(targetBranch);
    setGhSourceMode('branch');
    setGhReleaseTag('');
    setGhSubPath('');
    setGhReposList([]);
    setSelectedCommitSha(null);
    setTrackerDismissed(false);
    setBusyAction(`gh-select:${targetFullName}`);

    try {
      const res = await authFetch('/api/smart-update/github/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: targetFullName,
          branch: targetBranch,
          sourceMode: 'branch',
          releaseTag: '',
          subPath: '',
          token: ghToken.trim() || undefined,
          includeCore: ghIncludeCore,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setGhPreview(null);
        setSelectedGhPaths([]);
        setGhToken('');
        if (data.status?.repo) setGhRepo(data.status.repo);
        if (data.status?.branch) setGhBranch(data.status.branch);
        notify('success', `เลือกใช้และบันทึก Repository "${targetFullName}" (${targetBranch}) ลง MySQL เรียบร้อยแล้ว`);
        await fetchStatus(false);
        await fetchGhCommits(data.status?.branch || targetBranch);
      } else {
        notify('error', data?.message || data?.error || `ไม่สามารถสลับไปใช้ ${targetFullName} ได้`);
        await fetchStatus(false);
      }
    } catch {
      notify('error', 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อเปลี่ยน Repository ได้');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectGithub = async () => {
    const cleanedRepo = ghRepo.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00A0]/g, '').trim();
    if (!cleanedRepo) {
      notify('error', 'กรุณาระบุชื่อ Repository (เช่น owner/repo หรือ https://github.com/owner/repo)');
      return;
    }
    setBusyAction('gh-connect');
    try {
      const res = await authFetch('/api/smart-update/github/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: cleanedRepo,
          branch: ghBranch.trim() || 'main',
          sourceMode: ghSourceMode,
          releaseTag: ghReleaseTag.trim(),
          subPath: ghSubPath.trim(),
          token: ghToken.trim() || undefined,
          includeCore: ghIncludeCore,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        const nextRepo = data.status?.repo || cleanedRepo;
        if (ghPreview && ghPreview.repo && ghPreview.repo.toLowerCase() !== String(nextRepo).toLowerCase()) {
          setGhPreview(null);
          setSelectedGhPaths([]);
        }
        if (data.status?.repo) setGhRepo(data.status.repo);
        notify('success', data.message || 'บันทึก Repository และ Token ลง MySQL และเชื่อมต่อ GitHub สำเร็จ');
        setGhToken('');
        setSelectedCommitSha(null);
        await fetchStatus(false);
        await fetchGhCommits(data.status?.branch || ghBranch.trim() || 'main');
      } else {
        notify('error', data?.message || data?.error || 'เชื่อมต่อ GitHub ไม่สำเร็จ');
      }
    } catch {
      notify('error', 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อบันทึกข้อมูล GitHub ได้');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckGithub = async () => {
    setTrackerDismissed(false);
    setBusyAction('gh-check');
    try {
      let res = await authFetch('/api/smart-update/github/check', { method: 'POST' });
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) res = await authFetch('/api/smart-update/github/check', { method: 'POST' });
      }
      const { data, isHtml } = await safeReadJson(res);
      if (isHtml) {
        notify('error', `เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ${res.status}) — กรุณารีสตาร์ท Node.js Server แล้วลองใหม่`);
        return;
      }
      if (res.ok && data) {
        notify(data.hasUpdate ? 'info' : 'success', data.message);
        await fetchStatus(false);
        await fetchGhCommits(status?.github?.branch);
      } else {
        notify('error', data?.message || data?.error || `ตรวจสอบ GitHub ไม่สำเร็จ (HTTP ${res.status})`);
        await fetchStatus(false);
      }
    } catch (err: any) {
      notify('error', `ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อตรวจสอบ GitHub ได้${err?.message ? ` (${err.message})` : ''}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStageGithub = async (targetRef?: string, scrollToPreview = false) => {
    const refToUse = (typeof targetRef === 'string' && targetRef.trim() ? targetRef.trim() : selectedCommitSha) || undefined;
    if (typeof targetRef === 'string' && targetRef.trim()) {
      setSelectedCommitSha(targetRef.trim());
    }
    setTrackerDismissed(false);
    setBusyAction(refToUse ? `gh-stage:${refToUse}` : 'gh-stage');
    try {
      const doReq = () =>
        authFetch('/api/smart-update/github/stage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: refToUse }),
        });
      let res = await doReq();
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) res = await doReq();
      }
      const { data, isHtml } = await safeReadJson(res);
      if (isHtml) {
        notify('error', `เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ${res.status}) — กรุณารีสตาร์ท Node.js Server แล้วลองใหม่`);
        return;
      }
      if (res.ok && data?.preview) {
        setGhPreview(data.preview);
        setSelectedGhPaths(
          data.preview.items?.filter((i: any) => ghIncludeCore || i.category !== 'D_CORE_WORKER').map((i: any) => i.path) || []
        );
        notify('success', data.message);
        await fetchStatus(false);
        if (scrollToPreview) {
          setTimeout(() => {
            ghPreviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 120);
        }
      } else {
        notify('error', data?.message || data?.error || `วิเคราะห์ความต่างไม่สำเร็จ (HTTP ${res.status})`);
        await fetchStatus(false);
      }
    } catch (err: any) {
      notify('error', `ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อวิเคราะห์ความต่างได้${err?.message ? ` (${err.message})` : ''}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleBuildSystem = async () => {
    const ok = await confirm({
      title: 'Build ระบบ (Frontend & Backend)',
      message: 'ระบบจะรัน npm run build (vite build && esbuild server.ts) เพื่อสร้างไฟล์ dist/ ล่าสุดจากซอร์สโค้ดปัจจุบัน ใช้เวลาประมาณ 15–60 วินาที',
      confirmText: 'เริ่ม Build ทันที',
      cancelText: 'ยกเลิก',
      type: 'info',
    });
    if (!ok) return;
    setTrackerDismissed(false);
    setBusyAction('project-build');
    try {
      let res = await authFetch('/api/smart-update/build', { method: 'POST' });
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) res = await authFetch('/api/smart-update/build', { method: 'POST' });
      }
      const { data, isHtml } = await safeReadJson(res);
      if (isHtml) {
        notify('error', `เซิร์ฟเวอร์ตอบกลับไม่ถูกต้องระหว่าง Build (HTTP ${res.status}) — กรุณาตรวจสอบบนเซิร์ฟเวอร์`);
        return;
      }
      if (res.ok && data?.ok) {
        notify('success', data.outputSummary || 'Build ระบบสำเร็จเรียบร้อยแล้ว');
        await fetchStatus(false);
      } else {
        notify('error', data?.errorDetail || data?.outputSummary || data?.message || 'Build ระบบไม่สำเร็จ');
      }
    } catch (err: any) {
      notify('error', `ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อสั่ง Build ได้${err?.message ? ` (${err.message})` : ''}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleReloadServer = async () => {
    const ok = await confirm({
      title: 'Hot-Reload ระบบอัปเดต (ไม่ต้องรีสตาร์ท Node.js)',
      message: 'ระบบจะคอมไพล์และสลับเส้นทาง Smart Update ในหน่วยความจำทันที โดยไม่ต้องรีสตาร์ท Node.js Server (หาก Hot-Reload ไม่สำเร็จจะสลับไปใช้ tmp/restart.txt อัตโนมัติ)',
      confirmText: 'Hot-Reload ทันที',
      cancelText: 'ยกเลิก',
      type: 'info',
    });
    if (!ok) return;
    setBusyAction('server-reload');
    try {
      let res = await authFetch('/api/smart-update/reload', { method: 'POST' });
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) res = await authFetch('/api/smart-update/reload', { method: 'POST' });
      }
      const { data } = await safeReadJson(res);
      if (res.ok && data?.ok) {
        const noticeType = data.mode === 'hot-reload' ? 'success' : 'info';
        notify(
          noticeType,
          data.message ||
            (data.mode === 'hot-reload'
              ? 'Hot-Reload สำเร็จทันที โดยไม่ต้องรีสตาร์ท Node.js Server'
              : 'สั่งรีโหลดเบื้องหลังผ่าน tmp/restart.txt เรียบร้อยแล้ว')
        );
        await fetchStatus(false);
      } else {
        notify('error', data?.message || data?.error || 'ไม่สามารถ Hot-Reload ระบบได้');
      }
    } catch (err: any) {
      notify('error', `ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อ Hot-Reload ได้${err?.message ? ` (${err.message})` : ''}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickSyncLatest = async () => {
    const targetRef = selectedCommitSha || status?.github?.lastRemoteCommitSha || undefined;
    const matchedCommit = targetRef ? ghCommits.find((c: any) => c.sha === targetRef) : null;
    if (matchedCommit) {
      await handleInstantSyncCommit(matchedCommit);
      return;
    }
    const shortSha = targetRef ? String(targetRef).slice(0, 7) : status?.github?.branch || 'main';
    const msg = status?.github?.lastRemoteCommitMessage || 'Commit ล่าสุดบน GitHub';
    const ok = await confirm({
      title: `ซิงค์และอัปเดตทันที (${shortSha})`,
      message: `ระบบจะสำรองข้อมูลอัตโนมัติ ดาวน์โหลด และซิงค์ไฟล์ที่เปลี่ยนแปลงจาก "${msg}" ทันที (ไฟล์ Protected จะถูกข้ามอัตโนมัติ)${ghIncludeCore ? ' รวมถึงไฟล์หมวด D (Hot-Reload ทันทีไม่ต้องรีสตาร์ท Node.js)' : ''}${ghAutoBuild ? ' และ Build หน้าเว็บอัตโนมัติ (ใช้งานได้ทันทีโดยไม่ต้องรีสตาร์ท Node.js)' : ''}`,
      confirmText: 'ซิงค์และอัปเดตทันที',
      cancelText: 'ยกเลิก',
      type: 'warning',
    });
    if (!ok) return;
    setTrackerDismissed(false);
    setBusyAction('gh-quick-sync');
    try {
      const doReq = () =>
        authFetch('/api/smart-update/github/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ref: targetRef,
            includeCore: ghIncludeCore,
            includeFrontendBuild: true,
            autoBuild: ghAutoBuild,
            autoReload: true,
          }),
        });
      let res = await doReq();
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) res = await doReq();
      }
      const { data, isHtml } = await safeReadJson(res);
      if (isHtml) {
        notify('error', `เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ${res.status}) — หากเป็นการ Build ที่ใช้เวลานาน กรุณาตรวจสอบสถานะในประวัติหรือรีสตาร์ทเซิร์ฟเวอร์`);
        return;
      }
      if (res.ok && data) {
        if (data.preview) {
          setGhPreview(data.preview);
          setSelectedGhPaths(
            data.preview.items?.filter((i: any) => ghIncludeCore || i.category !== 'D_CORE_WORKER').map((i: any) => i.path) || []
          );
        }
        const noticeType = data.skippedCoreCount > 0 || data.dependenciesChanged ? 'info' : 'success';
        notify(noticeType, data.message || `ซิงค์และอัปเดตจาก ${shortSha} สำเร็จ`);
        await fetchStatus(false);
        await fetchGhCommits(status?.github?.branch);
      } else {
        notify('error', data?.message || data?.error || `ซิงค์และอัปเดตไม่สำเร็จ (HTTP ${res.status})`);
        await fetchStatus(false);
      }
    } catch (err: any) {
      notify('error', `ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่ออัปเดตได้${err?.message ? ` (${err.message})` : ''}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleViewGhDiff = async (filePath: string) => {
    if (!ghPreview?.stagingId) return;
    setBusyAction(`diff:${filePath}`);
    try {
      const res = await authFetch(
        `/api/smart-update/github/diff-file?stagingId=${encodeURIComponent(ghPreview.stagingId)}&path=${encodeURIComponent(filePath)}`
      );
      const { data, isHtml } = await safeReadJson(res);
      if (!isHtml && res.ok && data?.diff) {
        setDiffModal(data.diff);
      } else {
        notify('error', data?.error || `ไม่สามารถเปิด Diff ได้ (HTTP ${res.status})`);
      }
    } catch {
      notify('error', 'ไม่สามารถเชื่อมต่อเพื่อเปิด Diff ได้');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstantSyncCommit = async (commit: any) => {
    if (!commit?.sha) return;
    const summaryLine = String(commit.message || '').split('\n')[0];
    const ok = await confirm({
      title: `อัปเดตทันทีเป็น Commit ${commit.shortSha || String(commit.sha).slice(0, 7)}`,
      message: `ระบบจะสำรองข้อมูลอัตโนมัติ ดาวน์โหลด และซิงค์ไฟล์ที่เปลี่ยนแปลงจาก "${summaryLine || commit.sha}" ทันที (ไฟล์ Protected จะถูกข้ามอัตโนมัติ)${ghIncludeCore ? ' รวมถึงไฟล์หมวด D (Hot-Reload ทันทีไม่ต้องรีสตาร์ท Node.js)' : ''}${ghAutoBuild ? ' และ Build หน้าเว็บอัตโนมัติ (ใช้งานได้ทันทีโดยไม่ต้องรีสตาร์ท Node.js)' : ''}`,
      confirmText: 'อัปเดตทันที',
      cancelText: 'ยกเลิก',
      type: 'warning',
    });
    if (!ok) return;
    setSelectedCommitSha(commit.sha);
    setTrackerDismissed(false);
    setBusyAction(`gh-sync:${commit.sha}`);
    try {
      const doReq = () =>
        authFetch('/api/smart-update/github/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ref: commit.sha,
            includeCore: ghIncludeCore,
            includeFrontendBuild: true,
            autoBuild: ghAutoBuild,
            autoReload: true,
          }),
        });
      let res = await doReq();
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) res = await doReq();
      }
      const { data, isHtml } = await safeReadJson(res);
      if (isHtml) {
        notify('error', `เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ${res.status}) — กรุณาตรวจสอบสถานะในประวัติหรือรีสตาร์ทเซิร์ฟเวอร์`);
        return;
      }
      if (res.ok && data) {
        if (data.preview) {
          setGhPreview(data.preview);
          setSelectedGhPaths(
            data.preview.items?.filter((i: any) => ghIncludeCore || i.category !== 'D_CORE_WORKER').map((i: any) => i.path) || []
          );
        }
        const noticeType = data.skippedCoreCount > 0 || data.dependenciesChanged ? 'info' : 'success';
        notify(noticeType, data.message || `อัปเดตเป็น Commit ${commit.shortSha || String(commit.sha).slice(0, 7)} สำเร็จ`);
        await fetchStatus(false);
        await fetchGhCommits(status?.github?.branch);
      } else {
        notify('error', data?.message || data?.error || `อัปเดต Commit ไม่สำเร็จ (HTTP ${res.status})`);
        await fetchStatus(false);
      }
    } catch (err: any) {
      notify('error', `ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่ออัปเดต Commit ได้${err?.message ? ` (${err.message})` : ''}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncGithub = async () => {
    if (!ghPreview?.stagingId) return;
    if (selectedGhPaths.length === 0) {
      notify('error', 'กรุณาเลือกไฟล์ที่ต้องการซิงค์อย่างน้อย 1 ไฟล์');
      return;
    }
    const ok = await confirm({
      title: 'ยืนยันการซิงค์ไฟล์จาก GitHub',
      message: `ระบบจะสำรองข้อมูลก่อนอัปเดต และเขียนทับไฟล์ที่เลือกจำนวน ${selectedGhPaths.length} ไฟล์ (ไฟล์ Protected จะถูกข้ามอัตโนมัติ)${ghAutoBuild ? ' จากนั้น Build และ Hot-Reload อัตโนมัติโดยไม่ต้องรีสตาร์ท Node.js Server' : ''}`,
      confirmText: 'ยืนยันซิงค์และอัปเดต',
      cancelText: 'ยกเลิก',
      type: 'warning',
    });
    if (!ok) return;
    setTrackerDismissed(false);
    setBusyAction('gh-sync');
    try {
      const doReq = () =>
        authFetch('/api/smart-update/github/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stagingId: ghPreview.stagingId,
            ref: ghPreview.commitSha || selectedCommitSha || undefined,
            includeCore: ghIncludeCore,
            includeFrontendBuild: true,
            autoBuild: ghAutoBuild,
            autoReload: true,
            selectedPaths: selectedGhPaths,
          }),
        });
      let res = await doReq();
      if (res.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.token) res = await doReq();
      }
      const { data, isHtml } = await safeReadJson(res);
      if (isHtml) {
        notify('error', `เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ${res.status}) — กรุณาตรวจสอบสถานะในประวัติหรือรีสตาร์ทเซิร์ฟเวอร์`);
        return;
      }
      if (res.ok && data) {
        const noticeType = data.skippedCoreCount > 0 || data.dependenciesChanged ? 'info' : 'success';
        notify(noticeType, data.message);
        await fetchStatus(false);
        await fetchGhCommits(status?.github?.branch);
      } else {
        notify('error', data?.message || data?.error || `ซิงค์ไม่สำเร็จ (HTTP ${res.status})`);
      }
    } catch (err: any) {
      notify('error', `ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์เพื่อซิงค์ได้${err?.message ? ` (${err.message})` : ''}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectGithub = async () => {
    const ok = await confirm({
      title: 'ยกเลิกการเชื่อมต่อ GitHub',
      message: 'ต้องการยกเลิกการเชื่อมต่อและลบ Token ที่เข้ารหัสไว้หรือไม่?',
      confirmText: 'ยกเลิกการเชื่อมต่อ',
      cancelText: 'ปิด',
      type: 'delete',
    });
    if (!ok) return;
    setBusyAction('gh-disconnect');
    try {
      const res = await authFetch('/api/smart-update/github/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearToken: true }),
      });
      if (res.ok) {
        setGhPreview(null);
        setSelectedGhPaths([]);
        setGhCommits([]);
        setGhCommitsError(null);
        setSelectedCommitSha(null);
        setGhRepo('');
        notify('info', 'ยกเลิกการเชื่อมต่อ GitHub เรียบร้อยแล้ว');
        await fetchStatus(false);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenWorkspaceFile = async (relPath: string) => {
    setBusyAction(`read:${relPath}`);
    try {
      const res = await authFetch(`/api/smart-update/files/read?path=${encodeURIComponent(relPath)}`);
      const data = await res.json();
      if (res.ok) {
        setActiveFile({
          path: data.path,
          content: data.content || '',
          category: data.category,
          editable: Boolean(data.editable),
          sha256: data.sha256,
        });
        setEditorDraft(data.content || '');
      } else {
        notify('error', data?.error || 'ไม่สามารถเปิดไฟล์ได้');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveWorkspaceFile = async () => {
    if (!activeFile) return;
    const ok = await confirm({
      title: `ยืนยันการบันทึก ${activeFile.path}`,
      message: 'ระบบจะสำรองไฟล์เดิมอัตโนมัติก่อนเขียนไฟล์ใหม่',
      confirmText: 'บันทึกไฟล์',
      cancelText: 'ยกเลิก',
      type: 'warning',
    });
    if (!ok) return;
    setBusyAction('save-file');
    try {
      const res = await authFetch('/api/smart-update/files/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: activeFile.path, content: editorDraft }),
      });
      const data = await res.json();
      if (res.ok) {
        setActiveFile({ ...activeFile, content: editorDraft, sha256: data.sha256 });
        notify('success', data.message);
        await fetchStatus(false);
      } else {
        notify('error', data?.message || data?.error || 'บันทึกไฟล์ไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadArchive = async (file: File) => {
    const form = new FormData();
    form.append('package', file);
    setBusyAction('upload');
    try {
      const res = await authFetch('/api/smart-update/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (res.ok && data.preview) {
        setUploadPreview(data.preview);
        notify('success', data.message);
      } else {
        notify('error', data?.message || data?.error || 'อัปโหลดแพ็กเกจไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCommitArchive = async () => {
    if (!uploadPreview?.stagingId) return;
    setBusyAction('upload-commit');
    try {
      const res = await authFetch('/api/smart-update/upload/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stagingId: uploadPreview.stagingId }),
      });
      const data = await res.json();
      if (res.ok) {
        setUploadPreview(null);
        notify('success', data.message);
        await fetchStatus(false);
      } else {
        notify('error', data?.message || data?.error || 'ติดตั้งแพ็กเกจไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBackup = async () => {
    setBusyAction('bkp-create');
    try {
      const res = await authFetch('/api/smart-update/backups/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'สำรองข้อมูลผ่าน Smart Update Dashboard' }),
      });
      const data = await res.json();
      if (res.ok) {
        notify('success', `สร้างสำรองข้อมูล ${data.backup?.backupId} สำเร็จ`);
        await fetchStatus(false);
      } else {
        notify('error', data?.error || 'สำรองข้อมูลไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreBackup = async (backupId: string) => {
    const ok = await confirm({
      title: 'ยืนยันการกู้คืนไฟล์สำรอง',
      message: `ต้องการกู้คืนไฟล์จาก ${backupId} กลับไปยังพื้นที่ทำงานหรือไม่?`,
      confirmText: 'กู้คืนข้อมูล',
      cancelText: 'ยกเลิก',
      type: 'warning',
    });
    if (!ok) return;
    setBusyAction(`restore:${backupId}`);
    try {
      const res = await authFetch('/api/smart-update/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId }),
      });
      const data = await res.json();
      if (res.ok) {
        notify('success', data.message);
        await fetchStatus(false);
      } else {
        notify('error', data?.message || data?.error || 'กู้คืนไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunMigrations = async () => {
    const ok = await confirm({
      title: 'ยืนยันการรัน Database Migrations',
      message: 'ระบบจะสำรองไฟล์ Migration ก่อนดำเนินการ และจะไม่ลบข้อมูลที่มีอยู่เดิม',
      confirmText: 'รัน Migrations',
      cancelText: 'ยกเลิก',
      type: 'warning',
    });
    if (!ok) return;
    setBusyAction('mig-run');
    try {
      const res = await authFetch('/api/smart-update/migrations/run', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        notify('success', data.message);
        await fetchStatus(false);
      } else {
        notify('error', data?.message || data?.error || 'รัน Migration ไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollbackMigration = async (migrationId?: string) => {
    const ok = await confirm({
      title: 'ยืนยันการย้อนกลับ Migration',
      message: 'จะรันสคริปต์ย้อนกลับแบบไม่ทำลายข้อมูล (ลบเฉพาะ Index ใหม่)',
      confirmText: 'ย้อนกลับ',
      cancelText: 'ยกเลิก',
      type: 'delete',
    });
    if (!ok) return;
    setBusyAction('mig-rollback');
    try {
      const res = await authFetch('/api/smart-update/migrations/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ migrationId }),
      });
      const data = await res.json();
      if (res.ok) {
        notify('success', data.message);
        await fetchStatus(false);
      } else {
        notify('error', data?.message || data?.error || 'ย้อนกลับไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePolicy = async () => {
    if (!policyDraft) return;
    setBusyAction('policy');
    try {
      const res = await authFetch('/api/smart-update/policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(policyDraft),
      });
      const data = await res.json();
      if (res.ok) {
        setPolicyDraft(data.policy);
        notify('success', 'บันทึกนโยบายการอัปเดตสำเร็จ');
        await fetchStatus(false);
      } else {
        notify('error', data?.error || 'บันทึกนโยบายไม่สำเร็จ');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const filteredWorkspaceFiles = useMemo(() => {
    const q = workspaceSearch.trim().toLowerCase();
    if (!q) return workspaceFiles.slice(0, 120);
    return workspaceFiles.filter((f) => f.path.toLowerCase().includes(q)).slice(0, 120);
  }, [workspaceFiles, workspaceSearch]);

  const logsList = useMemo(() => {
    if (!status?.logs) return [];
    return status.logs[logFilter] || [];
  }, [status, logFilter]);

  const tabs: Array<{ id: SubTab; label: string; icon: any }> = [
    { id: 'overview', label: 'ภาพรวม', icon: ShieldCheck },
    { id: 'github', label: 'GitHub Sync', icon: GitBranch },
    { id: 'manifests', label: 'Manifest & Release', icon: Package },
    { id: 'workspace', label: 'ไฟล์ & แพ็กเกจ', icon: FolderCog },
    { id: 'migrations', label: 'DB & Backups', icon: Database },
    { id: 'policy', label: 'นโยบาย & ประวัติ', icon: Settings2 },
  ];

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Smart Update Engine"
        description="ศูนย์ตรวจสอบเวอร์ชัน ซิงค์โค้ดจาก GitHub เปรียบเทียบ Diff ลงนาม Manifest และจัดการ Migration แบบปลอดภัย"
        action={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void fetchStatus()} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              รีเฟรช
            </Button>
            <Button variant="primary" size="sm" onClick={handleCheckUpdates} disabled={busyAction === 'check'}>
              <ShieldCheck className="w-3.5 h-3.5" />
              {busyAction === 'check' ? 'กำลังตรวจ...' : 'ตรวจสอบอัปเดต'}
            </Button>
          </div>
        }
      />

      {notice && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-lg border text-xs ${
            notice.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : notice.type === 'error'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : 'border-[var(--border-light)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
          }`}
        >
          <span className="flex items-center gap-2">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {progress?.active && (
        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              {progress.message}
            </span>
            <span className="font-mono tabular-nums text-[var(--text-secondary)]">{progress.percent}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full bg-[var(--primary-color)] transition-all duration-300"
              style={{ width: `${progress.percent || 0}%` }}
            />
          </div>
        </Card>
      )}

      {/* Inline Admin Token Verification Card when session token is missing/expired */}
      {authRequired && (
        <Card className="p-6 max-w-lg mx-auto space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-500">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">ยืนยันสิทธิ์ผู้ดูแลระบบ (Smart Update Auth)</h3>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                เซสชันโทเค็นความปลอดภัยยังไม่พร้อมใช้งานหรือหมดอายุ กรุณากรอกรหัสผ่านบัญชีผู้ดูแลระบบเพื่อออกโทเค็นใหม่
              </p>
            </div>
          </div>
          {reauthError && (
            <div className="px-3 py-2 rounded-md border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-300">
              {reauthError}
            </div>
          )}
          <form onSubmit={handleInlineReauth} className="space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">ชื่อผู้ใช้งาน (Admin)</label>
              <Input value={reauthUsername} onChange={(e) => setReauthUsername(e.target.value)} autoComplete="username" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">รหัสผ่าน</label>
              <Input
                type="password"
                value={reauthPassword}
                onChange={(e) => setReauthPassword(e.target.value)}
                placeholder="กรอกรหัสผ่านผู้ดูแลระบบ"
                autoComplete="current-password"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" size="sm" onClick={() => void fetchStatus()} disabled={reauthBusy}>
                ลองโหลดใหม่อีกครั้ง
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={reauthBusy}>
                <ShieldCheck className="w-3.5 h-3.5" />
                {reauthBusy ? 'กำลังยืนยัน...' : 'ยืนยันตัวตน'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Horizontal Tab Bar */}
      {!authRequired && (
      <div className="flex items-center gap-1 border-b border-[var(--border-light)] overflow-x-auto">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                active
                  ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {!authRequired && subTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="เวอร์ชันปัจจุบัน"
              value={`v${status?.currentVersion || '3.0.0'}`}
              sublabel={status?.latestVersion && status.latestVersion !== status.currentVersion ? `พร้อมอัปเดต v${status.latestVersion}` : 'ตรงกับล่าสุด'}
            />
            <KpiCard
              label="GitHub Sync"
              value={status?.github?.enabled ? (status.github.hasPendingUpdate ? 'มีอัปเดต' : 'เชื่อมแล้ว') : 'ปิดอยู่'}
              sublabel={status?.github?.repo || 'ยังไม่ได้เชื่อม Repository'}
            />
            <KpiCard
              label="MySQL & Migrations"
              value={`${status?.migrations?.appliedCount ?? 0}/${(status?.migrations?.appliedCount ?? 0) + (status?.migrations?.pendingCount ?? 0)}`}
              sublabel={status?.mysqlOnline ? `MySQL: ${status?.mysqlStorage?.databaseName || 'Connected'}` : 'โหมด Local Fallback'}
            />
            <KpiCard
              label="Runtime"
              value={status?.nodeVersion || 'Node.js'}
              sublabel={`Uptime ${formatUptime(status?.nodeUptimeSec || 0)} · ${status?.runtimeMode || 'dev'}`}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-5 lg:col-span-2 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">การจัดหมวดหมู่ไฟล์ความปลอดภัย (A–F Policy)</h3>
                <span className="text-[11px] text-[var(--text-secondary)]">ปรับเข้ากับ React + Vite + Express</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(status?.fileCategoriesSummary || []).map((c: any) => (
                  <div
                    key={c.code}
                    className="p-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        Category {c.code} — {c.label}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--border-light)] bg-[var(--bg-card)] text-[var(--text-secondary)]">
                        {c.restart ? 'Restart' : c.code === 'F' ? 'Locked' : 'Safe'}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-[var(--text-secondary)] truncate">{c.target}</p>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-4">
              <h3 className="text-sm font-semibold">สถานะการล็อก & การทำงานล่าสุด</h3>
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between py-2 border-b border-[var(--border-light)]">
                  <span className="text-[var(--text-secondary)]">Update Lock</span>
                  <span className="font-mono font-medium">
                    {status?.lock?.locked ? `Locked (${status.lock.operation})` : 'พร้อมทำงาน'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[var(--border-light)]">
                  <span className="text-[var(--text-secondary)]">โหมดบำรุงรักษา</span>
                  <span className="font-mono font-medium">
                    {status?.policy?.maintenanceMode ? 'เปิดใช้งาน' : 'ปกติ'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[var(--border-light)]">
                  <span className="text-[var(--text-secondary)]">Manifest ทั้งหมด</span>
                  <span className="font-mono tabular-nums">{status?.manifests?.length ?? 0}</span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[var(--text-secondary)]">ไฟล์สำรองข้อมูล</span>
                  <span className="font-mono tabular-nums">{status?.backups?.length ?? 0}</span>
                </div>
              </div>
              <div className="pt-2 flex flex-col gap-2">
                <Button variant="secondary" size="sm" onClick={() => setSubTab('github')} className="w-full justify-between">
                  <span className="inline-flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5" />
                    ไปที่ GitHub Sync
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
                <Button variant="secondary" size="sm" onClick={handleCreateBackup} disabled={busyAction === 'bkp-create'} className="w-full justify-between">
                  <span className="inline-flex items-center gap-1.5">
                    <Download className="w-3.5 h-3.5" />
                    สำรองข้อมูลทันที
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: GITHUB SYNC */}
      {!authRequired && subTab === 'github' && (() => {
        const gh = status?.github;
        const ghHasUpdate = Boolean(gh?.hasPendingUpdate);
        const ghHasError = Boolean(gh?.lastError);
        const ghShortSha = (selectedCommitSha || ghPreview?.commitSha || gh?.lastRemoteCommitSha || '').slice(0, 7);
        const isGhTrackerOp =
          progress && (progress.operation === 'github-check' || progress.operation === 'github-diff' || progress.operation === 'github-sync');
        const showTracker = Boolean(isGhTrackerOp && !trackerDismissed);
        const trackerPct = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
        const trackerDone = progress?.stage === 'completed';
        const trackerFailed = progress?.stage === 'failed';
        const trackerRunning = Boolean(progress?.active);
        const trackerRadius = 18;
        const trackerCircumference = 2 * Math.PI * trackerRadius;
        const trackerStrokeOffset = trackerCircumference - (trackerPct / 100) * trackerCircumference;
        const anyGhActionBusy = Boolean(
          busyAction && (busyAction === 'gh-check' || busyAction === 'gh-quick-sync' || busyAction.startsWith('gh-stage') || busyAction.startsWith('gh-sync'))
        );

        const defaultSteps =
          progress?.operation === 'github-diff'
            ? [
                { id: 'download', title: '1. เชื่อมต่อ GitHub & ดาวน์โหลด', subtitle: 'ดึงซอร์สโค้ดจากรีโมทและแตกไฟล์', status: trackerDone ? 'completed' : 'pending' },
                { id: 'scan', title: '2. สแกนและเทียบ SHA-256', subtitle: 'เปรียบเทียบไฟล์กับเครื่องปัจจุบัน', status: trackerDone ? 'completed' : 'pending' },
                { id: 'summary', title: '3. สรุปผลและจัดหมวดไฟล์', subtitle: 'แยกไฟล์เพิ่ม / แก้ไข / Protected', status: trackerDone ? 'completed' : 'pending' },
              ]
            : progress?.operation === 'github-sync'
            ? [
                { id: 'backup', title: '1. สำรองข้อมูลและตรวจสอบ', subtitle: 'ดาวน์โหลดและสร้าง Backup ก่อนอัปเดต', status: trackerDone ? 'completed' : 'pending' },
                { id: 'apply', title: '2. ซิงค์ไฟล์ที่เลือก', subtitle: 'คัดลอกไฟล์และข้าม Protected', status: trackerDone ? 'completed' : 'pending' },
                { id: 'finalize', title: '3. ตรวจสอบและบันทึกประวัติ', subtitle: 'อัปเดต SHA ล่าสุดและบันทึก Log', status: trackerDone ? 'completed' : 'pending' },
              ]
            : [
                { id: 'db', title: '1. ซิงค์ฐานข้อมูล', subtitle: 'ตรวจสอบการตั้งค่าล่าสุด', status: trackerDone ? 'completed' : 'pending' },
                { id: 'api', title: '2. ดึง GitHub API', subtitle: 'เชื่อมต่อข้อมูลจากรีโมท', status: trackerDone ? 'completed' : 'pending' },
                { id: 'sha', title: '3. เทียบ SHA & บันทึก', subtitle: 'อัปเดตสถานะ Commit ล่าสุด', status: trackerDone ? 'completed' : 'pending' },
              ];
        const trackerSteps: any[] = Array.isArray(progress?.steps) && progress.steps.length > 0 ? progress.steps : defaultSteps;

        const footerChangedCount = ghPreview?.counts?.total ?? 0;
        const footerUnchangedCount = ghPreview?.unchangedCount ?? 0;
        const footerBlockedCount = ghPreview?.counts?.blocked ?? 0;

        return (
        <div className="space-y-5">
          {/* GitHub Command Center (matches screenshot layout, uses system theme) */}
          {gh?.enabled && (
            <div className="space-y-3">
              {/* 1. Status Banner */}
              <div
                className={`rounded-xl border px-4 py-3.5 flex items-center justify-between gap-4 transition-colors ${
                  ghHasError
                    ? 'border-rose-500/35 bg-rose-500/10'
                    : ghHasUpdate
                    ? 'border-amber-500/35 bg-amber-500/10'
                    : gh?.lastRemoteCommitSha
                    ? 'border-emerald-500/30 bg-emerald-500/10'
                    : 'border-[var(--border-light)] bg-[var(--bg-card)]'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-full shrink-0 flex items-center justify-center ${
                      ghHasError
                        ? 'bg-rose-500 text-white'
                        : ghHasUpdate
                        ? 'bg-amber-500 text-white'
                        : gh?.lastRemoteCommitSha
                        ? 'bg-emerald-500 text-white'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-light)]'
                    }`}
                  >
                    {ghHasError ? (
                      <AlertTriangle className="w-5 h-5" />
                    ) : ghHasUpdate ? (
                      <DownloadCloud className="w-5 h-5" />
                    ) : (
                      <CheckCircle2 className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div
                      className={`text-sm font-bold leading-snug ${
                        ghHasError
                          ? 'text-rose-700 dark:text-rose-300'
                          : ghHasUpdate
                          ? 'text-amber-700 dark:text-amber-300'
                          : gh?.lastRemoteCommitSha
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {ghHasError
                        ? 'ไม่สามารถตรวจสอบ GitHub ได้'
                        : ghHasUpdate
                        ? 'พบ Commit ใหม่บน GitHub'
                        : gh?.lastRemoteCommitSha
                        ? 'โค้ดบนเครื่องตรงกับ GitHub ล่าสุดแล้ว'
                        : 'พร้อมตรวจสอบอัปเดตจาก GitHub'}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {ghHasError
                        ? gh.lastError
                        : 'กด "ดู Diff การเปลี่ยนแปลงล่าสุด" หรือ "ซิงค์และอัปเดตทันที"'}
                    </p>
                  </div>
                </div>

                {/* Laptop + GitHub themed vector illustration */}
                <div className="hidden sm:flex shrink-0 items-center justify-center" aria-hidden="true">
                  <div className="relative w-20 h-14 flex items-center justify-center">
                    <svg viewBox="0 0 88 56" className="w-20 h-14">
                      <rect x="14" y="6" width="60" height="38" rx="4" fill="var(--bg-card)" stroke="var(--border-medium)" strokeWidth="2.5" />
                      <rect x="18" y="10" width="52" height="30" rx="2" fill="var(--bg-elevated)" />
                      <path
                        d="M44 16c-5.5 0-10 4.5-10 10 0 4.4 2.9 8.2 6.8 9.5.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.1-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.2-4.6-1.1-4.6-4.9 0-1.1.4-2 1-2.7-.1-.2-.4-1.3.1-2.6 0 0 .8-.3 2.7 1a9.4 9.4 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .5 1.3.2 2.4.1 2.6.6.7 1 1.6 1 2.7 0 3.8-2.3 4.7-4.6 4.9.4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5A10 10 0 0 0 54 26c0-5.5-4.5-10-10-10z"
                        fill="var(--text-primary)"
                      />
                      <path d="M6 46h76l-4 5H10l-4-5z" fill="var(--border-medium)" />
                    </svg>
                    <span className="absolute -top-0.5 right-0 w-6 h-6 rounded-full bg-sky-500 text-white flex items-center justify-center shadow border-2 border-[var(--bg-card)]">
                      <ArrowRight className="w-3.5 h-3.5 -rotate-90" />
                    </span>
                    <span className="absolute bottom-0.5 right-1 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow border-2 border-[var(--bg-card)]">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. Three Full-Width Stacked Primary Action Buttons */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleCheckGithub}
                  disabled={anyGhActionBusy}
                  className="w-full h-11 rounded-xl border border-[var(--border-medium)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-card)] text-[var(--text-primary)] text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${busyAction === 'gh-check' ? 'animate-spin' : ''}`} />
                  {busyAction === 'gh-check' ? 'กำลังตรวจ Commit ใหม่...' : 'ตรวจ Commit ใหม่'}
                </button>

                <button
                  type="button"
                  onClick={handleQuickSyncLatest}
                  disabled={anyGhActionBusy}
                  className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 shadow-sm"
                >
                  <DownloadCloud className={`w-4 h-4 ${busyAction === 'gh-quick-sync' || (busyAction && busyAction.startsWith('gh-sync')) ? 'animate-pulse' : ''}`} />
                  {busyAction === 'gh-quick-sync' || (busyAction && busyAction.startsWith('gh-sync'))
                    ? 'กำลังซิงค์และอัปเดต...'
                    : 'ซิงค์และอัปเดตทันที'}
                </button>

                <button
                  type="button"
                  onClick={() => handleStageGithub(undefined, true)}
                  disabled={anyGhActionBusy}
                  className="w-full h-11 px-4 rounded-xl bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 text-sm font-semibold flex items-center justify-center relative transition-opacity disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2">
                    <FileDiff className={`w-4 h-4 ${busyAction && busyAction.startsWith('gh-stage') ? 'animate-pulse' : ''}`} />
                    {busyAction && busyAction.startsWith('gh-stage')
                      ? 'กำลังวิเคราะห์ความต่าง...'
                      : 'ดู Diff การเปลี่ยนแปลงล่าสุด'}
                  </span>
                  <ChevronRight className="w-4 h-4 absolute right-4 opacity-80" />
                </button>
              </div>

              {/* 3. Live Progress & Result Tracker Card */}
              {showTracker && (
                <Card className="p-4 sm:p-5 space-y-4">
                  {/* Tracker Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl shrink-0 flex items-center justify-center border ${
                          trackerFailed
                            ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : trackerDone
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                        }`}
                      >
                        {trackerFailed ? (
                          <AlertTriangle className="w-5 h-5" />
                        ) : trackerDone ? (
                          <CheckCircle2 className="w-5 h-5" />
                        ) : (
                          <RefreshCw className="w-5 h-5 animate-spin" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-[var(--text-primary)] leading-snug">
                          {progress?.title ||
                            (progress?.operation === 'github-diff'
                              ? 'ดู Diff การเปลี่ยนแปลงล่าสุด'
                              : progress?.operation === 'github-sync'
                              ? 'ซิงค์และอัปเดตจาก GitHub'
                              : 'ตรวจ Commit ใหม่บน GitHub')}
                        </h3>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                          {progress?.subtitle || progress?.message}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`hidden sm:inline-flex px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                          trackerFailed
                            ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                            : trackerDone
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        {trackerFailed ? 'ไม่สำเร็จ' : trackerDone ? 'เสร็จสิ้น' : 'กำลังทำงาน'}
                      </span>

                      <div className="relative w-11 h-11 flex items-center justify-center">
                        <svg className="w-11 h-11 -rotate-90" viewBox="0 0 44 44">
                          <circle
                            cx="22"
                            cy="22"
                            r={trackerRadius}
                            fill="none"
                            stroke="var(--border-light)"
                            strokeWidth="3.5"
                          />
                          <circle
                            cx="22"
                            cy="22"
                            r={trackerRadius}
                            fill="none"
                            stroke={trackerFailed ? '#e11d48' : trackerDone ? '#10b981' : '#0ea5e9'}
                            strokeWidth="3.5"
                            strokeLinecap="round"
                            strokeDasharray={trackerCircumference}
                            strokeDashoffset={trackerStrokeOffset}
                            className="transition-all duration-300"
                          />
                        </svg>
                        <span className="absolute text-[10px] font-bold font-mono tabular-nums text-[var(--text-primary)]">
                          {trackerPct}%
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setTrackerDismissed(true)}
                        className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                        title="ซ่อนหน้าต่างสถานะ"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Striped Animated Progress Bar */}
                  <div className="h-2.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden border border-[var(--border-light)]/60">
                    <div
                      className={`h-full transition-all duration-300 progress-stripes ${
                        trackerFailed
                          ? 'bg-rose-500'
                          : trackerDone
                          ? 'bg-emerald-500'
                          : 'bg-sky-500'
                      }`}
                      style={{ width: `${trackerPct}%` }}
                    />
                  </div>

                  {/* Inner Result Card */}
                  <div className="rounded-xl border border-[var(--border-light)] bg-[var(--bg-secondary)] p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-full shrink-0 bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center justify-center">
                        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="var(--text-primary)" aria-hidden="true">
                          <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.54-3.87-1.54-.52-1.32-1.28-1.67-1.28-1.67-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.8 1.19 1.83 1.19 3.08 0 4.41-2.69 5.39-5.25 5.67.41.35.78 1.05.78 2.12v3.14c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
                        </svg>
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-bold text-[var(--text-primary)] leading-snug break-words">
                          {progress?.resultHeadline || progress?.message}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          จาก GitHub Repository:{' '}
                          <span className="font-mono font-medium text-[var(--text-primary)]">
                            {progress?.repoName || gh.repo}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg border border-[var(--border-light)] bg-[var(--bg-card)] px-3.5 py-2.5 flex items-start gap-2.5">
                      {trackerFailed ? (
                        <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      ) : trackerRunning ? (
                        <RefreshCw className="w-4 h-4 text-sky-500 shrink-0 mt-0.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">ผลลัพธ์</div>
                        <div className="text-xs font-mono text-[var(--text-primary)] break-words leading-relaxed">
                          {progress?.resultDetail || progress?.message}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 3 Clickable Pipeline Steps */}
                  <div className="space-y-2">
                    {trackerSteps.map((step: any, idx: number) => {
                      const isExpanded = expandedStepId === step.id;
                      const st = step.status || 'pending';
                      return (
                        <div
                          key={step.id || idx}
                          className="rounded-xl border border-[var(--border-light)] bg-[var(--bg-secondary)] overflow-hidden transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedStepId(isExpanded ? null : step.id)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-elevated)]/60 transition-colors"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center border ${
                                  st === 'completed'
                                    ? 'bg-emerald-500 border-emerald-500 text-white'
                                    : st === 'failed'
                                    ? 'bg-rose-500 border-rose-500 text-white'
                                    : st === 'running'
                                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-600 dark:text-sky-400'
                                    : 'bg-[var(--bg-card)] border-[var(--border-light)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {st === 'completed' ? (
                                  <Check className="w-4 h-4 stroke-[2.5]" />
                                ) : st === 'failed' ? (
                                  <X className="w-4 h-4 stroke-[2.5]" />
                                ) : st === 'running' ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <span className="text-xs font-mono font-semibold">{idx + 1}</span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div
                                  className={`text-xs font-semibold truncate ${
                                    st === 'completed'
                                      ? 'text-emerald-700 dark:text-emerald-300'
                                      : st === 'failed'
                                      ? 'text-rose-700 dark:text-rose-300'
                                      : 'text-[var(--text-primary)]'
                                  }`}
                                >
                                  {step.title}
                                </div>
                                <div className="text-[11px] text-[var(--text-secondary)] truncate">{step.subtitle}</div>
                              </div>
                            </div>
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                            )}
                          </button>
                          {isExpanded && (
                            <div className="px-4 py-2.5 border-t border-[var(--border-light)] bg-[var(--bg-card)] text-[11px] font-mono text-[var(--text-secondary)] break-words">
                              {step.detail || (st === 'completed' ? 'ดำเนินการเรียบร้อยแล้ว' : st === 'running' ? 'กำลังดำเนินการ...' : 'รอขั้นตอนก่อนหน้า')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </Card>
              )}

              {/* 4. Compact Bottom Summary Bar */}
              <div className="rounded-xl border border-[var(--border-light)] bg-[var(--bg-card)] px-4 py-2.5 text-center text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                Commit <span className="font-mono font-semibold text-[var(--text-primary)]">{ghShortSha || '-'}</span>{' '}
                ({gh.sourceMode === 'release' ? gh.lastRemoteReleaseTag || 'latest' : gh.branch || 'main'})
                {ghPreview ? (
                  <>
                    {' '}· เปลี่ยน <span className="font-semibold text-[var(--text-primary)]">{footerChangedCount}</span> ไฟล์
                    {' '}· ตรงกันแล้ว <span className="font-semibold text-emerald-600 dark:text-emerald-400">{footerUnchangedCount}</span> ไฟล์
                    {footerBlockedCount > 0 ? (
                      <> · ป้องกัน {footerBlockedCount} ไฟล์</>
                    ) : null}
                  </>
                ) : (
                  <> · กด “ดู Diff การเปลี่ยนแปลงล่าสุด” เพื่อเปรียบเทียบไฟล์</>
                )}
              </div>
            </div>
          )}

          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">เชื่อมต่อ GitHub Repository</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Token จะถูกเข้ารหัสด้วย AES-256-GCM และไม่ถูกส่งกลับไปยังเบราว์เซอร์
                </p>
              </div>
              {status?.github?.enabled && (
                <Button variant="secondary" size="sm" onClick={handleDisconnectGithub}>
                  <Unlink className="w-3.5 h-3.5" />
                  ยกเลิกการเชื่อมต่อ
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">Repository (owner/repo หรือ URL)</label>
                <Input
                  value={ghRepo}
                  onChange={(e) => setGhRepo(e.target.value)}
                  placeholder="sriwanich/saraban2570"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">โหมด</label>
                <Select value={ghSourceMode} onChange={(e) => setGhSourceMode(e.target.value as 'branch' | 'release')}>
                  <option value="branch">Branch</option>
                  <option value="release">Release Tag</option>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {ghSourceMode === 'release' ? 'Release Tag (เว้นว่าง = ล่าสุด)' : 'Branch'}
                </label>
                {ghSourceMode === 'release' ? (
                  <Input value={ghReleaseTag} onChange={(e) => setGhReleaseTag(e.target.value)} placeholder="v2.6.1" />
                ) : (
                  <Input value={ghBranch} onChange={(e) => setGhBranch(e.target.value)} placeholder="main" />
                )}
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">Subpath (ถ้ามี)</label>
                <Input value={ghSubPath} onChange={(e) => setGhSubPath(e.target.value)} placeholder="เว้นว่าง = root" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div className="md:col-span-2 space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                  GitHub Personal Access Token {status?.github?.hasToken ? `(บันทึกแล้ว: ${status.github.tokenMasked})` : '(สำหรับ Private Repo)'}
                </label>
                <Input
                  type="password"
                  value={ghToken}
                  onChange={(e) => setGhToken(e.target.value)}
                  placeholder="github_pat_... หรือ ghp_..."
                />
                <p className="text-[11px] text-[var(--text-secondary)]">
                  จัดเก็บ Repository และ Token (เข้ารหัส AES-256-GCM) ลงฐานข้อมูล MySQL อัตโนมัติ · Fine-grained Token ต้องเปิดสิทธิ์ <span className="font-mono">Contents: Read-only</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={handleListGhRepos} disabled={Boolean(busyAction && (busyAction === 'gh-repos' || busyAction.startsWith('gh-select:')))}>
                  <Search className="w-3.5 h-3.5" />
                  {busyAction === 'gh-repos' ? 'กำลังดึง...' : 'เลือก Repo'}
                </Button>
                <Button variant="primary" size="sm" onClick={handleConnectGithub} disabled={Boolean(busyAction && (busyAction === 'gh-connect' || busyAction.startsWith('gh-select:')))}>
                  <GitBranch className="w-3.5 h-3.5" />
                  {busyAction === 'gh-connect' ? 'กำลังบันทึก...' : 'บันทึก & ทดสอบ'}
                </Button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={ghIncludeCore}
                  onChange={(e) => setGhIncludeCore(e.target.checked)}
                  className="rounded border-[var(--border-light)]"
                />
                อนุญาตให้รวมไฟล์หมวด D (Backend Core) เมื่อซิงค์จาก GitHub
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={ghAutoBuild}
                  onChange={(e) => setGhAutoBuild(e.target.checked)}
                  className="rounded border-[var(--border-light)]"
                />
                Build ระบบและ Hot-Reload อัตโนมัติหลังซิงค์ (ไม่ต้องรีสตาร์ท Node.js Server)
              </label>
            </div>

            {ghReposList.length > 0 && (
              <div className="border border-[var(--border-light)] rounded-lg max-h-56 overflow-y-auto divide-y divide-[var(--border-light)] bg-[var(--bg-secondary)]">
                {ghReposList.map((r) => {
                  const isCurrentRepo = Boolean(status?.github?.repo && status.github.repo.toLowerCase() === String(r.fullName || '').toLowerCase());
                  const isSwitching = busyAction === `gh-select:${r.fullName}`;
                  return (
                    <button
                      key={r.fullName}
                      type="button"
                      disabled={isSwitching}
                      onClick={() => void handleSelectAndUseRepo(r)}
                      className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-3 transition-colors disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-medium text-[var(--text-primary)] truncate">
                          {r.fullName}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 tabular-nums">
                          {r.private ? 'Private' : 'Public'} · {r.defaultBranch}
                          {isCurrentRepo ? ' · กำลังใช้งานอยู่' : ''}
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-[var(--text-primary)] whitespace-nowrap shrink-0">
                        {isSwitching ? 'กำลังสลับ...' : isCurrentRepo ? 'เลือกแล้ว' : 'เลือกใช้แทน →'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {status?.github?.enabled && (
              <div className="pt-3 border-t border-[var(--border-light)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs space-y-0.5 min-w-0 flex-1">
                    <div className="font-mono font-medium">
                      {status.github.repo} ({status.github.sourceMode === 'release' ? status.github.lastRemoteReleaseTag || 'latest' : status.github.branch})
                    </div>
                    <div className="text-[var(--text-secondary)]">
                      Remote ล่าสุด: {status.github.lastRemoteCommitSha ? status.github.lastRemoteCommitSha.slice(0, 7) : '-'} ·{' '}
                      {status.github.lastRemoteCommitMessage || 'ยังไม่มีข้อมูล'}
                    </div>
                    {selectedCommitSha && (
                      <div className="flex items-center gap-2 pt-0.5 text-[11px] text-sky-600 dark:text-sky-400">
                        <span className="font-mono">
                          กำลังเลือกใช้ Commit: {selectedCommitSha.slice(0, 7)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedCommitSha(null)}
                          className="underline hover:opacity-80"
                        >
                          กลับไปใช้ล่าสุด
                        </button>
                      </div>
                    )}
                    {status.github.lastError && (
                      <div className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                        {status.github.lastError}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={handleCheckGithub} disabled={busyAction === 'gh-check'}>
                      <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'gh-check' ? 'animate-spin' : ''}`} />
                      ตรวจ Commit
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleStageGithub()}
                      disabled={Boolean(busyAction && busyAction.startsWith('gh-stage'))}
                    >
                      <FileDiff className="w-3.5 h-3.5" />
                      {busyAction && busyAction.startsWith('gh-stage')
                        ? 'กำลังวิเคราะห์...'
                        : selectedCommitSha
                        ? `Diff Commit ${selectedCommitSha.slice(0, 7)}`
                        : 'วิเคราะห์ความต่าง (Stage)'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleBuildSystem}
                      disabled={busyAction === 'project-build'}
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      {busyAction === 'project-build' ? 'กำลัง Build...' : 'Build ระบบ'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleReloadServer}
                      disabled={busyAction === 'server-reload'}
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${busyAction === 'server-reload' ? 'animate-spin' : ''}`} />
                      {busyAction === 'server-reload' ? 'กำลัง Hot-Reload...' : 'Hot-Reload'}
                    </Button>
                  </div>
                </div>

                {/* Recent Commits List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold flex items-center gap-1.5">
                      <GitCommit className="w-3.5 h-3.5" />
                      รายการ Commit ล่าสุด
                      {ghCommits.length > 0 && (
                        <span className="font-mono font-normal text-[11px] text-[var(--text-secondary)]">
                          ({ghCommits.length})
                        </span>
                      )}
                    </h4>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => fetchGhCommits(status.github.branch)}
                      disabled={ghCommitsLoading}
                    >
                      <RefreshCw className={`w-3 h-3 ${ghCommitsLoading ? 'animate-spin' : ''}`} />
                      รีเฟรชรายการ
                    </Button>
                  </div>

                  {ghCommitsError && (
                    <div className="px-3 py-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-[11px] text-rose-700 dark:text-rose-300">
                      {ghCommitsError}
                    </div>
                  )}

                  {ghCommitsLoading && ghCommits.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-[var(--text-secondary)] border border-[var(--border-light)] rounded-lg">
                      กำลังโหลดรายการ Commit จาก GitHub...
                    </div>
                  ) : ghCommits.length === 0 && !ghCommitsError ? (
                    <div className="px-3 py-4 text-center text-xs text-[var(--text-secondary)] border border-[var(--border-light)] rounded-lg">
                      ยังไม่มีรายการ Commit กด “รีเฟรชรายการ” เพื่อดึงข้อมูลล่าสุด
                    </div>
                  ) : ghCommits.length > 0 ? (
                    <div className="border border-[var(--border-light)] rounded-lg max-h-[340px] overflow-y-auto divide-y divide-[var(--border-light)]">
                      {ghCommits.map((c: any) => {
                        const isSelected = selectedCommitSha === c.sha;
                        const isStagingThis = busyAction === `gh-stage:${c.sha}`;
                        const isSyncingThis = busyAction === `gh-sync:${c.sha}`;
                        const anyBusy = Boolean(busyAction && (busyAction.startsWith('gh-stage') || busyAction.startsWith('gh-sync')));
                        return (
                          <div
                            key={c.sha}
                            className={`px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
                              isSelected ? 'bg-sky-500/10' : 'hover:bg-[var(--bg-elevated)]/60'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-light)]">
                                  {c.shortSha || String(c.sha).slice(0, 7)}
                                </span>
                                {c.isSynced && (
                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                                    ใช้งานอยู่
                                  </span>
                                )}
                                {c.isLatest && (
                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded border border-[var(--border-light)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                                    ล่าสุด
                                  </span>
                                )}
                                {isSelected && (
                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded border border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-300">
                                    เลือกอยู่
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-medium text-[var(--text-primary)] break-words">
                                {String(c.message || '').split('\n')[0] || '(ไม่มีข้อความ Commit)'}
                              </div>
                              <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>{c.author || 'unknown'}</span>
                                <span>·</span>
                                <span className="tabular-nums">{formatCommitDate(c.date)}</span>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <Button
                                variant={isSelected ? 'primary' : 'secondary'}
                                size="sm"
                                onClick={() => setSelectedCommitSha(isSelected ? null : c.sha)}
                                disabled={anyBusy}
                              >
                                <Check className="w-3 h-3" />
                                {isSelected ? 'เลือกอยู่' : 'เลือกใช้'}
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => handleStageGithub(c.sha)}
                                disabled={anyBusy}
                              >
                                <FileDiff className={`w-3 h-3 ${isStagingThis ? 'animate-pulse' : ''}`} />
                                {isStagingThis ? 'กำลังโหลด...' : 'Diff'}
                              </Button>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => handleInstantSyncCommit(c)}
                                disabled={anyBusy}
                              >
                                <Zap className={`w-3 h-3 ${isSyncingThis ? 'animate-pulse' : ''}`} />
                                {isSyncingThis ? 'กำลังอัปเดต...' : 'อัปเดตทันที'}
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </Card>

          {ghPreview && (() => {
            const selectablePaths = (ghPreview.items || [])
              .filter((i: any) => ghIncludeCore || i.category !== 'D_CORE_WORKER')
              .map((i: any) => i.path);
            const allSelectableChecked =
              selectablePaths.length > 0 && selectablePaths.every((p: string) => selectedGhPaths.includes(p));
            return (
            <div ref={ghPreviewRef} className="scroll-mt-4">
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">
                    ผลการเปรียบเทียบไฟล์ ({ghPreview.repo} · <span className="font-mono">{String(ghPreview.commitSha || '').slice(0, 7)}</span>)
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                    เปลี่ยนแปลง {ghPreview.counts?.total || 0} ไฟล์ · เหมือนเดิม {ghPreview.unchangedCount || 0} · บล็อก (Protected) {ghPreview.counts?.blocked || 0}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSelectedGhPaths(allSelectableChecked ? [] : selectablePaths)}
                    disabled={selectablePaths.length === 0}
                  >
                    {allSelectableChecked ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด'}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleSyncGithub}
                    disabled={busyAction === 'gh-sync' || selectedGhPaths.length === 0}
                  >
                    <Check className="w-3.5 h-3.5" />
                    ซิงค์ไฟล์ที่เลือก ({selectedGhPaths.length})
                  </Button>
                </div>
              </div>

              {ghPreview.items?.length === 0 ? (
                <EmptyState title="ไม่พบความแตกต่าง" description="ไฟล์บนเครื่องตรงกับ GitHub ล่าสุดทั้งหมดแล้ว" />
              ) : (
                <DataTable>
                  <thead>
                    <tr>
                      <Th className="w-10">เลือก</Th>
                      <Th>ไฟล์</Th>
                      <Th>หมวด</Th>
                      <Th>การกระทำ</Th>
                      <Th className="text-right">ขนาด</Th>
                      <Th className="text-right">ตรวจสอบ</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {ghPreview.items.slice(0, 150).map((item: any) => {
                      const cat = CATEGORY_META[item.category] || CATEGORY_META.B_PARTIAL_BUILD;
                      const isCoreBlocked = item.category === 'D_CORE_WORKER' && !ghIncludeCore;
                      const checked = selectedGhPaths.includes(item.path);
                      return (
                        <tr key={item.path} className="hover:bg-[var(--bg-elevated)]/60">
                          <Td>
                            <input
                              type="checkbox"
                              disabled={isCoreBlocked}
                              checked={checked && !isCoreBlocked}
                              onChange={(e) => {
                                setSelectedGhPaths((prev) =>
                                  e.target.checked ? [...prev, item.path] : prev.filter((p) => p !== item.path)
                                );
                              }}
                            />
                          </Td>
                          <Td className="font-mono text-[11px]">{item.path}</Td>
                          <Td>
                            <span className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-mono ${cat.tone}`}>
                              {cat.label}
                            </span>
                          </Td>
                          <Td className="text-[11px] font-mono uppercase">{item.action}</Td>
                          <Td className="text-right font-mono tabular-nums text-[11px]">{formatBytes(item.size)}</Td>
                          <Td className="text-right">
                            <Button variant="ghost" size="sm" onClick={() => handleViewGhDiff(item.path)}>
                              <FileDiff className="w-3.5 h-3.5" />
                              ดู Diff
                            </Button>
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </DataTable>
              )}
            </Card>
            </div>
            );
          })()}
        </div>
        );
      })()}

      {/* TAB 3: MANIFESTS & RELEASES */}
      {!authRequired && subTab === 'manifests' && (
        <div className="space-y-6">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-semibold">สร้าง Signed Release Manifest (HMAC-SHA256)</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">เวอร์ชัน</label>
                <Input value={manifestVersion} onChange={(e) => setManifestVersion(e.target.value)} placeholder="2.6.1" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">ขอบเขต</label>
                <Select value={manifestScope} onChange={(e) => setManifestScope(e.target.value as any)}>
                  <option value="all">All (ยกเว้น Protected)</option>
                  <option value="static">Static Only (A)</option>
                  <option value="frontend">Frontend (A+B)</option>
                  <option value="core">Backend Core (C+D)</option>
                  <option value="config">Config Only (E)</option>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">คำอธิบาย</label>
                <Input value={manifestDesc} onChange={(e) => setManifestDesc(e.target.value)} placeholder="Release notes..." />
              </div>
              <Button variant="primary" size="sm" onClick={handleGenerateManifest} disabled={busyAction === 'manifest-gen'}>
                <Package className="w-3.5 h-3.5" />
                {busyAction === 'manifest-gen' ? 'กำลังสร้าง...' : 'สร้าง Manifest'}
              </Button>
            </div>
          </Card>

          {verifyReport && (
            <Card className="p-4 space-y-2 border-[var(--border-light)]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">
                  ผลการตรวจสอบความสมบูรณ์: <span className="font-mono">{verifyReport.releaseId}</span>
                </span>
                <span className={verifyReport.valid ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-rose-600 dark:text-rose-400 font-medium'}>
                  {verifyReport.valid ? 'Valid (ผ่านทุกเกณฑ์)' : 'พบความไม่สอดคล้อง'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                Signature: {verifyReport.signatureValid ? 'OK' : 'Invalid'} · ตรวจไฟล์บนดิสก์ {verifyReport.checkedFiles} ไฟล์ · ไม่ตรงกัน {verifyReport.mismatchedFiles?.length || 0} ไฟล์
              </p>
              {verifyReport.mismatchedFiles?.length > 0 && (
                <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400 max-h-24 overflow-y-auto">
                  {verifyReport.mismatchedFiles.slice(0, 15).join(', ')}
                </div>
              )}
            </Card>
          )}

          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-semibold">ประวัติ Manifest ที่ลงนามแล้ว</h3>
            {!status?.manifests?.length ? (
              <EmptyState title="ยังไม่มี Manifest" description="คลิก “สร้าง Manifest” หรือ “ตรวจสอบอัปเดต” เพื่อสร้างชุดแรก" />
            ) : (
              <DataTable>
                <thead>
                  <tr>
                    <Th>Release ID</Th>
                    <Th>Version</Th>
                    <Th>Scope</Th>
                    <Th>ไฟล์</Th>
                    <Th>Signature</Th>
                    <Th>สร้างเมื่อ</Th>
                    <Th className="text-right">ตรวจสอบ</Th>
                  </tr>
                </thead>
                <tbody>
                  {status.manifests.map((m: any) => (
                    <tr key={m.release_id} className="hover:bg-[var(--bg-elevated)]/60">
                      <Td className="font-mono text-[11px]">{m.release_id}</Td>
                      <Td className="font-mono tabular-nums">v{m.version}</Td>
                      <Td className="font-mono text-[11px]">{m.scope}</Td>
                      <Td className="font-mono tabular-nums text-[11px]">{m.counts?.total ?? 0}</Td>
                      <Td className="font-mono text-[11px] text-[var(--text-secondary)]">{m.signaturePreview || '-'}</Td>
                      <Td className="font-mono text-[11px] text-[var(--text-secondary)]">{m.created_at}</Td>
                      <Td className="text-right">
                        <Button variant="secondary" size="sm" onClick={() => handleVerifyManifest(m.release_id)}>
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Verify
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            )}
          </Card>
        </div>
      )}

      {/* TAB 4: WORKSPACE & UPLOAD */}
      {!authRequired && subTab === 'workspace' && (
        <div className="space-y-6">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">อัปโหลดแพ็กเกจอัปเดต (.tar.gz / .tgz)</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  ระบบจะ Stage และตรวจสอบ SHA-256 ก่อนเขียนไฟล์จริง พร้อมบล็อกไฟล์ Protected อัตโนมัติ
                </p>
              </div>
              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-[var(--border-light)] bg-[var(--bg-elevated)] text-xs font-medium cursor-pointer hover:opacity-85">
                <Upload className="w-3.5 h-3.5" />
                {busyAction === 'upload' ? 'กำลังวิเคราะห์...' : 'เลือกไฟล์ .tar.gz'}
                <input
                  type="file"
                  accept=".tar.gz,.tgz,application/gzip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadArchive(f);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>

            {uploadPreview && (
              <div className="p-4 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-medium">
                    {uploadPreview.fileName} — เพิ่ม {uploadPreview.counts?.add}, แก้ไข {uploadPreview.counts?.modify}, บล็อก {uploadPreview.counts?.blocked}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setUploadPreview(null)}>ยกเลิก</Button>
                    <Button variant="primary" size="sm" onClick={handleCommitArchive} disabled={busyAction === 'upload-commit'}>
                      ติดตั้งแพ็กเกจ
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold">โครงสร้างไฟล์</h3>
                <Button variant="ghost" size="sm" onClick={fetchWorkspaceTree}>
                  <RefreshCw className="w-3 h-3" />
                </Button>
              </div>
              <Input
                value={workspaceSearch}
                onChange={(e) => setWorkspaceSearch(e.target.value)}
                placeholder="ค้นหาชื่อไฟล์..."
              />
              <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--border-light)] border border-[var(--border-light)] rounded-md">
                {filteredWorkspaceFiles.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    disabled={f.protected}
                    onClick={() => handleOpenWorkspaceFile(f.path)}
                    className={`w-full px-2.5 py-2 text-left text-[11px] flex items-center justify-between gap-2 transition-colors ${
                      activeFile?.path === f.path ? 'bg-[var(--bg-elevated)] font-medium' : 'hover:bg-[var(--bg-elevated)]/60'
                    } ${f.protected ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <span className="font-mono truncate">{f.path}</span>
                    {f.protected && <Lock className="w-3 h-3 shrink-0 text-rose-500" />}
                  </button>
                ))}
              </div>
            </Card>

            <Card className="p-4 lg:col-span-2 flex flex-col space-y-3">
              {!activeFile ? (
                <EmptyState title="เลือกไฟล์เพื่อตรวจสอบหรือแก้ไข" description="ไฟล์หมวด F (Protected) เช่น .env, uploads และ db_store.json จะถูกล็อกไว้อัตโนมัติ" />
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-light)]">
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold truncate">{activeFile.path}</div>
                      <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                        {CATEGORY_META[activeFile.category]?.label || activeFile.category} · SHA-256: {activeFile.sha256?.slice(0, 12)}…
                      </div>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!activeFile.editable || busyAction === 'save-file' || editorDraft === activeFile.content}
                      onClick={handleSaveWorkspaceFile}
                    >
                      <Save className="w-3.5 h-3.5" />
                      บันทึก (สำรองอัตโนมัติ)
                    </Button>
                  </div>
                  <textarea
                    value={editorDraft}
                    onChange={(e) => setEditorDraft(e.target.value)}
                    readOnly={!activeFile.editable}
                    spellCheck={false}
                    className="w-full min-h-[380px] p-3 rounded-md border border-[var(--border-light)] bg-[var(--bg-secondary)] font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-[var(--primary-color)]"
                  />
                </>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 5: DB MIGRATIONS & BACKUPS */}
      {!authRequired && subTab === 'migrations' && (
        <div className="space-y-6">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Database Migrations & MySQL Persistence</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  สถานะ MySQL:{' '}
                  {status?.mysqlOnline
                    ? `เชื่อมต่อแล้ว (${status?.mysqlStorage?.databaseName || 'MySQL'}) · ${status?.mysqlStorage?.tablesReady ? 'ตาราง Smart Update พร้อมใช้งาน' : 'กำลังเตรียมตาราง'}`
                    : 'ออฟไลน์ (กำลังใช้ Local Fallback)'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => handleRollbackMigration()} disabled={busyAction === 'mig-rollback'}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  Rollback ล่าสุด
                </Button>
                <Button variant="primary" size="sm" onClick={handleRunMigrations} disabled={busyAction === 'mig-run'}>
                  <Database className="w-3.5 h-3.5" />
                  รัน Pending Migrations
                </Button>
              </div>
            </div>

            {status?.mysqlStorage?.connected && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <div className="p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)]">
                  <div className="text-[10px] font-mono text-[var(--text-secondary)]">smart_update_config</div>
                  <div className="font-mono font-semibold tabular-nums mt-0.5">{status.mysqlStorage.counts?.config ?? 0} รายการ</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)]">
                  <div className="text-[10px] font-mono text-[var(--text-secondary)]">smart_update_logs</div>
                  <div className="font-mono font-semibold tabular-nums mt-0.5">{status.mysqlStorage.counts?.logs ?? 0} รายการ</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)]">
                  <div className="text-[10px] font-mono text-[var(--text-secondary)]">smart_update_manifests</div>
                  <div className="font-mono font-semibold tabular-nums mt-0.5">{status.mysqlStorage.counts?.manifests ?? 0} รายการ</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)]">
                  <div className="text-[10px] font-mono text-[var(--text-secondary)]">smart_update_backups</div>
                  <div className="font-mono font-semibold tabular-nums mt-0.5">{status.mysqlStorage.counts?.backups ?? 0} รายการ</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)]">
                  <div className="text-[10px] font-mono text-[var(--text-secondary)]">schema_migrations</div>
                  <div className="font-mono font-semibold tabular-nums mt-0.5">{status.mysqlStorage.counts?.migrations ?? 0} รายการ</div>
                </div>
              </div>
            )}

            <DataTable>
              <thead>
                <tr>
                  <Th>Migration</Th>
                  <Th>รายละเอียด</Th>
                  <Th>สถานะ</Th>
                  <Th>ดำเนินการเมื่อ</Th>
                </tr>
              </thead>
              <tbody>
                {(status?.migrations?.items || []).map((m: any) => (
                  <tr key={m.id}>
                    <Td>
                      <div className="font-medium text-xs">{m.name}</div>
                      <div className="font-mono text-[10px] text-[var(--text-secondary)]">{m.id}</div>
                    </Td>
                    <Td className="text-xs text-[var(--text-secondary)] max-w-md">{m.description}</Td>
                    <Td>
                      <span
                        className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-mono ${
                          m.status === 'applied'
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : m.status === 'rolled_back'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'border-[var(--border-light)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {m.status}
                      </span>
                    </Td>
                    <Td className="font-mono text-[11px] text-[var(--text-secondary)]">{m.appliedAt || '-'}</Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </Card>

          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Pre-Update Snapshot Backups</h3>
              <Button variant="secondary" size="sm" onClick={handleCreateBackup} disabled={busyAction === 'bkp-create'}>
                <Download className="w-3.5 h-3.5" />
                สร้าง Snapshot ใหม่
              </Button>
            </div>
            {!status?.backups?.length ? (
              <EmptyState title="ยังไม่มีไฟล์สำรอง" description="ระบบจะสร้าง Snapshot อัตโนมัติก่อนแก้ไขไฟล์ ซิงค์ GitHub หรือรัน Migration" />
            ) : (
              <DataTable>
                <thead>
                  <tr>
                    <Th>Backup ID</Th>
                    <Th>ขอบเขต</Th>
                    <Th>ไฟล์</Th>
                    <Th>ขนาด</Th>
                    <Th>สร้างเมื่อ</Th>
                    <Th className="text-right">จัดการ</Th>
                  </tr>
                </thead>
                <tbody>
                  {status.backups.map((b: any) => (
                    <tr key={b.backupId}>
                      <Td className="font-mono text-[11px]">{b.backupId}</Td>
                      <Td className="font-mono text-[11px]">{b.scopeTag}</Td>
                      <Td className="font-mono tabular-nums text-[11px]">{b.filesCount}</Td>
                      <Td className="font-mono tabular-nums text-[11px]">{formatBytes(b.sizeBytes)}</Td>
                      <Td className="font-mono text-[11px] text-[var(--text-secondary)]">{b.createdAt}</Td>
                      <Td className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={async () => {
                              try {
                                const res = await authFetch(`/api/smart-update/backups/download/${encodeURIComponent(b.backupId)}`);
                                if (!res.ok) {
                                  notify('error', 'ไม่สามารถดาวน์โหลดไฟล์สำรองได้');
                                  return;
                                }
                                const blob = await res.blob();
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = b.fileName || `${b.backupId}.tar.gz`;
                                document.body.appendChild(a);
                                a.click();
                                a.remove();
                                URL.revokeObjectURL(url);
                              } catch {
                                notify('error', 'เกิดข้อผิดพลาดในการดาวน์โหลดไฟล์สำรอง');
                              }
                            }}
                          >
                            <Download className="w-3 h-3" />
                            โหลด
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => handleRestoreBackup(b.backupId)}>
                            <RotateCcw className="w-3 h-3" />
                            กู้คืน
                          </Button>
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            )}
          </Card>
        </div>
      )}

      {/* TAB 6: POLICY & LOGS */}
      {!authRequired && subTab === 'policy' && (
        <div className="space-y-6">
          {policyDraft && (
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">นโยบายการอัปเดตอัตโนมัติ & โหมดบำรุงรักษา</h3>
                <Button variant="primary" size="sm" onClick={handleSavePolicy} disabled={busyAction === 'policy'}>
                  <Save className="w-3.5 h-3.5" />
                  บันทึกนโยบาย
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <label className="flex items-center gap-2 p-3 rounded-lg border border-[var(--border-light)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(policyDraft.autoCheckEnabled)}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, autoCheckEnabled: e.target.checked })}
                  />
                  เปิดการตรวจสอบอัปเดตอัตโนมัติเบื้องหลัง
                </label>
                <label className="flex items-center gap-2 p-3 rounded-lg border border-[var(--border-light)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(policyDraft.maintenanceMode)}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, maintenanceMode: e.target.checked })}
                  />
                  เปิดโหมดบำรุงรักษา (แสดงแถบแจ้งเตือนผู้ใช้ทุกคน)
                </label>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-secondary)]">รอบการตรวจสอบอัตโนมัติ (นาที)</label>
                  <Input
                    type="number"
                    min={5}
                    max={1440}
                    value={policyDraft.checkIntervalMinutes || 60}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, checkIntervalMinutes: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-secondary)]">ข้อความโหมดบำรุงรักษา</label>
                  <Input
                    value={policyDraft.maintenanceMessage || ''}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, maintenanceMessage: e.target.value })}
                  />
                </div>
              </div>
            </Card>
          )}

          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Terminal className="w-4 h-4" />
                ประวัติการทำงาน (Smart Update Logs)
              </h3>
              <div className="flex items-center gap-1">
                {(['all', 'update', 'deployment', 'security', 'error'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setLogFilter(cat)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                      logFilter === cat
                        ? 'border-[var(--primary-color)] bg-[var(--primary-color)] text-[var(--bg-base)]'
                        : 'border-[var(--border-light)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {logsList.length === 0 ? (
              <EmptyState title="ยังไม่มีบันทึกในหมวดนี้" description="กิจกรรมทั้งหมดจะถูกบันทึกที่นี่โดยอัตโนมัติ" />
            ) : (
              <div className="max-h-[380px] overflow-y-auto divide-y divide-[var(--border-light)] border border-[var(--border-light)] rounded-lg">
                {logsList.map((l: any) => (
                  <div key={l.id} className="px-3.5 py-2.5 text-xs flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 flex-1 min-w-[200px]">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--border-light)] bg-[var(--bg-elevated)]">
                          {l.action}
                        </span>
                        <span className="text-[11px] text-[var(--text-secondary)]">โดย {l.actor}</span>
                      </div>
                      <div className="text-[var(--text-primary)]">{l.detail}</div>
                    </div>
                    <span className="font-mono text-[10px] text-[var(--text-secondary)] tabular-nums shrink-0">{l.createdAt}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* DIFF VIEWER MODAL */}
      {diffModal && (
        <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-xl border border-[var(--border-light)] bg-[var(--bg-card)] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-light)]">
              <div className="min-w-0">
                <div className="text-xs font-mono font-semibold truncate">{diffModal.path}</div>
                <div className="text-[11px] text-[var(--text-secondary)] font-mono tabular-nums">
                  +{diffModal.stats?.added || 0} / -{diffModal.stats?.removed || 0} บรรทัด · {formatBytes(diffModal.oldSize)} → {formatBytes(diffModal.newSize)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setDiffViewMode((m) => (m === 'unified' ? 'split' : 'unified'))}>
                  {diffViewMode === 'unified' ? 'Unified' : 'Split'}
                </Button>
                <button type="button" onClick={() => setDiffModal(null)} className="p-1.5 rounded hover:bg-[var(--bg-elevated)]">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed bg-[var(--bg-secondary)]">
              {diffModal.isBinary ? (
                <div className="p-6 text-center text-[var(--text-secondary)]">{diffModal.notice}</div>
              ) : diffViewMode === 'split' ? (
                <div className="min-w-[680px] border border-[var(--border-light)] rounded-lg overflow-hidden">
                  <div className="grid grid-cols-2 border-b border-[var(--border-light)] bg-[var(--bg-elevated)] text-[10px] font-semibold text-[var(--text-secondary)]">
                    <div className="px-3 py-1.5 border-r border-[var(--border-light)]">เดิม (Local)</div>
                    <div className="px-3 py-1.5">ใหม่ (GitHub)</div>
                  </div>
                  {buildSplitDiffRows(diffModal.lines || []).map((row, idx) =>
                    row.kind === 'hunk' ? (
                      <div
                        key={idx}
                        className="px-3 py-1 text-[var(--text-secondary)] bg-[var(--bg-elevated)]/60 border-y border-[var(--border-light)]/60"
                      >
                        {row.text}
                      </div>
                    ) : (
                      <div key={idx} className="grid grid-cols-2 border-b border-[var(--border-light)]/30 last:border-b-0">
                        <div
                          className={`px-2 py-0.5 flex gap-2 border-r border-[var(--border-light)]/60 whitespace-pre-wrap break-all ${
                            row.left?.type === 'del'
                              ? 'bg-rose-500/15 text-rose-800 dark:text-rose-200'
                              : row.left
                              ? 'text-[var(--text-secondary)]'
                              : 'bg-[var(--bg-elevated)]/25'
                          }`}
                        >
                          <span className="w-8 shrink-0 text-right opacity-50 tabular-nums">{row.left?.oldLine ?? ''}</span>
                          <span className="w-3 shrink-0">{row.left?.type === 'del' ? '-' : ' '}</span>
                          <span className="flex-1">{row.left?.text ?? ''}</span>
                        </div>
                        <div
                          className={`px-2 py-0.5 flex gap-2 whitespace-pre-wrap break-all ${
                            row.right?.type === 'add'
                              ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                              : row.right
                              ? 'text-[var(--text-secondary)]'
                              : 'bg-[var(--bg-elevated)]/25'
                          }`}
                        >
                          <span className="w-8 shrink-0 text-right opacity-50 tabular-nums">{row.right?.newLine ?? ''}</span>
                          <span className="w-3 shrink-0">{row.right?.type === 'add' ? '+' : ' '}</span>
                          <span className="flex-1">{row.right?.text ?? ''}</span>
                        </div>
                      </div>
                    )
                  )}
                </div>
              ) : (
                <div className="space-y-0">
                  {(diffModal.lines || []).map((ln: any, idx: number) => (
                    <div
                      key={idx}
                      className={`px-2 py-0.5 whitespace-pre-wrap break-all flex gap-3 ${
                        ln.type === 'add'
                          ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                          : ln.type === 'del'
                          ? 'bg-rose-500/15 text-rose-800 dark:text-rose-200'
                          : ln.type === 'hunk'
                          ? 'text-[var(--text-secondary)] py-1 border-y border-[var(--border-light)]/50'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <span className="w-8 shrink-0 text-right opacity-50 tabular-nums">{ln.oldLine ?? ''}</span>
                      <span className="w-8 shrink-0 text-right opacity-50 tabular-nums">{ln.newLine ?? ''}</span>
                      <span className="w-3 shrink-0">{ln.type === 'add' ? '+' : ln.type === 'del' ? '-' : ' '}</span>
                      <span className="flex-1">{ln.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
