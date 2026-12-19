import crypto from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import * as tar from 'tar';
import {
  APP_ROOT,
  computeFileSha256,
  formatBangkokDateTime,
  normalizeUnixRelPath,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
} from './security';
import { mysqlInsertLog, mysqlSaveConfig, mysqlUpsertBackup } from './mysqlStore';
import type {
  SmartBackupInfo,
  UpdateLockState,
  UpdateLogItem,
  UpdatePolicyConfig,
  UpdateProgressState,
} from './types';

const STATE_DIR = path.join(SMART_UPDATES_ROOT, 'state');
const LOGS_DIR = path.join(SMART_UPDATES_ROOT, 'logs');
export const BACKUPS_DIR = path.join(SMART_UPDATES_ROOT, 'backups');
export const CONFIG_DIR = path.join(SMART_UPDATES_ROOT, 'config');
const LOGS_FILE = path.join(LOGS_DIR, 'smart_update_logs.json');
const POLICY_FILE = path.join(CONFIG_DIR, 'update-policy.json');
const LOCK_FILE = path.join(STATE_DIR, 'update.lock.json');
const BACKUP_INDEX_FILE = path.join(BACKUPS_DIR, 'backups_index.json');

export const progressEmitter = new EventEmitter();
progressEmitter.setMaxListeners(100);

export function ensureSmartUpdateDirs(): void {
  try {
    for (const dir of [SMART_UPDATES_ROOT, STATE_DIR, LOGS_DIR, BACKUPS_DIR, CONFIG_DIR]) {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }
  } catch {
    // non-fatal on restricted filesystem
  }
}

let currentProgress: UpdateProgressState = {
  active: false,
  jobId: null,
  mode: null,
  operation: null,
  stage: 'idle',
  percent: 0,
  downloadProgress: 0,
  verificationProgress: 0,
  deploymentProgress: 0,
  healthCheckStatus: 'pending',
  message: 'พร้อมรับการอัปเดต',
  stepDetail: null,
  startedAt: null,
  finishedAt: null,
  error: null,
};

let activeProgressOwnerJobId: string | null = null;

export function setProgressOwner(jobId: string | null): void {
  activeProgressOwnerJobId = jobId;
}

function clampPct(val: number | undefined, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function getUpdateProgress(): UpdateProgressState {
  return { ...currentProgress };
}

export function updateProgress(patch: Partial<UpdateProgressState>, ownerJobId?: string): UpdateProgressState {
  if (activeProgressOwnerJobId && ownerJobId && ownerJobId !== activeProgressOwnerJobId) {
    return { ...currentProgress };
  }
  const isNewJob = Boolean(patch.jobId && patch.jobId !== currentProgress.jobId);
  const next: UpdateProgressState = {
    ...currentProgress,
    ...(isNewJob
      ? {
          operation: null,
          stepDetail: null,
          title: null,
          subtitle: null,
          resultHeadline: null,
          resultDetail: null,
          repoName: null,
          commitSha: null,
          steps: [],
        }
      : {}),
    ...patch,
  };
  next.percent = clampPct(next.percent, currentProgress.percent);
  next.downloadProgress = clampPct(next.downloadProgress, currentProgress.downloadProgress);
  next.verificationProgress = clampPct(next.verificationProgress, currentProgress.verificationProgress);
  next.deploymentProgress = clampPct(next.deploymentProgress, currentProgress.deploymentProgress);
  currentProgress = next;
  progressEmitter.emit('progress', { ...currentProgress });
  return { ...currentProgress };
}

let inMemoryLockState: UpdateLockState = {
  locked: false,
  lockId: null,
  operation: null,
  lockedBy: null,
  lockedAt: null,
  expiresAt: null,
};
let inMemoryLogs: UpdateLogItem[] = [];
let inMemoryPolicy: UpdatePolicyConfig | null = null;
let inMemoryBackupIndex: SmartBackupInfo[] = [];

function writeJsonAtomic(filePath: string, data: unknown): boolean {
  ensureSmartUpdateDirs();
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    return false;
  }
}

function readLogsFromDisk(): UpdateLogItem[] {
  ensureSmartUpdateDirs();
  try {
    if (fs.existsSync(LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt/unreadable log
  }
  return inMemoryLogs;
}

export function appendUpdateLog(entry: Omit<UpdateLogItem, 'id' | 'createdAt'>): UpdateLogItem {
  const existing = [...readLogsFromDisk()];
  const nextId = existing.length > 0 ? Math.max(...existing.map((x) => Number(x.id) || 0)) + 1 : 1;
  const item: UpdateLogItem = {
    id: nextId,
    createdAt: formatBangkokDateTime(),
    ...entry,
  };
  existing.unshift(item);
  const sliced = existing.slice(0, 400);
  inMemoryLogs = sliced;
  writeJsonAtomic(LOGS_FILE, sliced);
  void mysqlInsertLog(item);
  return item;
}

export function getUpdateLogs(category?: UpdateLogItem['category'], limit = 100): UpdateLogItem[] {
  const all = readLogsFromDisk();
  const filtered = category ? all.filter((i) => i.category === category) : all;
  return filtered.slice(0, Math.max(1, Math.min(400, limit)));
}

const DEFAULT_POLICY: UpdatePolicyConfig = {
  autoCheckEnabled: true,
  autoApplyStatic: false,
  checkIntervalMinutes: 60,
  maintenanceMode: false,
  maintenanceMessage: 'ระบบสารบรรณกำลังอัปเดตเวอร์ชันใหม่ กรุณารอสักครู่',
  lastCheckedAt: null,
  latestAvailableVersion: null,
  latestAvailableReleaseId: null,
  manifestFeedUrl: '',
};

export function getUpdatePolicy(): UpdatePolicyConfig {
  ensureSmartUpdateDirs();
  if (inMemoryPolicy) return { ...DEFAULT_POLICY, ...inMemoryPolicy };
  try {
    if (fs.existsSync(POLICY_FILE)) {
      const disk = { ...DEFAULT_POLICY, ...JSON.parse(fs.readFileSync(POLICY_FILE, 'utf8')) };
      inMemoryPolicy = disk;
      return disk;
    }
  } catch {
    // fallback default
  }
  return { ...DEFAULT_POLICY };
}

export function saveUpdatePolicy(patch: Partial<UpdatePolicyConfig>): UpdatePolicyConfig {
  const merged: UpdatePolicyConfig = { ...getUpdatePolicy(), ...patch };
  merged.checkIntervalMinutes = Math.max(5, Math.min(1440, Number(merged.checkIntervalMinutes) || 60));
  inMemoryPolicy = merged;
  writeJsonAtomic(POLICY_FILE, merged);
  void mysqlSaveConfig('policy', merged, 'admin');
  return merged;
}

export function getUpdateLockState(): UpdateLockState {
  ensureSmartUpdateDirs();
  if (inMemoryLockState.locked && inMemoryLockState.expiresAt && new Date(inMemoryLockState.expiresAt).getTime() > Date.now()) {
    return { ...inMemoryLockState };
  }
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')) as UpdateLockState;
      if (parsed.locked && parsed.expiresAt && new Date(parsed.expiresAt).getTime() > Date.now()) {
        inMemoryLockState = parsed;
        return parsed;
      }
    }
  } catch {
    // treat as unlocked
  }
  return {
    locked: false,
    lockId: null,
    operation: null,
    lockedBy: null,
    lockedAt: null,
    expiresAt: null,
  };
}

export function acquireUpdateLock(
  operation: string,
  actor: string,
  ttlMs = 5 * 60_000
): { ok: boolean; lockId?: string; message?: string } {
  const current = getUpdateLockState();
  if (current.locked) {
    return {
      ok: false,
      message: `ระบบกำลังดำเนินการ "${current.operation}" โดย ${current.lockedBy} (ล็อกจะหมดอายุอัตโนมัติ)`,
    };
  }
  const lockId = `lock-${crypto.randomBytes(6).toString('hex')}`;
  const state: UpdateLockState = {
    locked: true,
    lockId,
    operation,
    lockedBy: actor,
    lockedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + ttlMs).toISOString(),
  };
  inMemoryLockState = state;
  writeJsonAtomic(LOCK_FILE, state);
  return { ok: true, lockId };
}

export function releaseUpdateLock(lockId?: string): void {
  const current = getUpdateLockState();
  if (lockId && current.lockId && current.lockId !== lockId) return;
  const unlocked: UpdateLockState = {
    locked: false,
    lockId: null,
    operation: null,
    lockedBy: null,
    lockedAt: null,
    expiresAt: null,
  };
  inMemoryLockState = unlocked;
  writeJsonAtomic(LOCK_FILE, unlocked);
}

function readBackupIndex(): SmartBackupInfo[] {
  ensureSmartUpdateDirs();
  try {
    if (fs.existsSync(BACKUP_INDEX_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(BACKUP_INDEX_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // fallback in-memory
  }
  return inMemoryBackupIndex;
}

export function listPreUpdateBackups(limit = 30): SmartBackupInfo[] {
  return readBackupIndex()
    .filter((b) => fs.existsSync(path.join(BACKUPS_DIR, path.basename(b.fileName))))
    .slice(0, limit);
}

export async function createPreUpdateSnapshotBackup(
  scopeTag: string,
  relFiles?: string[],
  note?: string
): Promise<SmartBackupInfo> {
  ensureSmartUpdateDirs();
  const safeTag = scopeTag.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'snapshot';
  const backupId = `bkp-${safeTag}-${Date.now().toString(36)}`;
  const fileName = `${backupId}.tar.gz`;
  const archivePath = resolveConfinedPath(BACKUPS_DIR, fileName);

  const candidates = (relFiles && relFiles.length > 0
    ? relFiles
    : ['package.json', 'index.html', 'vite.config.ts', 'smart-updates/config/update-policy.json', 'smart-updates/config/github-repo.json']
  )
    .map((p) => normalizeUnixRelPath(p))
    .filter((p) => {
      if (!p) return false;
      try {
        const abs = resolveConfinedPath(APP_ROOT, p);
        return fs.existsSync(abs) && fs.statSync(abs).isFile();
      } catch {
        return false;
      }
    });

  const uniqueFiles = Array.from(new Set(candidates));

  if (uniqueFiles.length > 0) {
    await tar.create(
      {
        gzip: true,
        file: archivePath,
        cwd: APP_ROOT,
        portable: true,
      },
      uniqueFiles
    );
  } else {
    // Create a minimal valid empty metadata marker archive
    const markerFile = path.join(STATE_DIR, `${backupId}.meta.json`);
    fs.writeFileSync(markerFile, JSON.stringify({ backupId, scopeTag, createdAt: new Date().toISOString() }, null, 2));
    await tar.create(
      {
        gzip: true,
        file: archivePath,
        cwd: STATE_DIR,
        portable: true,
      },
      [path.basename(markerFile)]
    );
    fs.unlinkSync(markerFile);
  }

  const stat = fs.statSync(archivePath);
  const sha256 = computeFileSha256(archivePath) || '';
  const info: SmartBackupInfo = {
    backupId,
    fileName,
    scopeTag: safeTag,
    createdAt: formatBangkokDateTime(),
    sizeBytes: stat.size,
    filesCount: uniqueFiles.length,
    sha256,
    note,
  };

  const index = [...readBackupIndex()];
  index.unshift(info);
  const slicedIndex = index.slice(0, 40);
  inMemoryBackupIndex = slicedIndex;
  writeJsonAtomic(BACKUP_INDEX_FILE, slicedIndex);
  void mysqlUpsertBackup(info);

  return info;
}

export async function restorePreUpdateBackup(
  backupId: string,
  actor: string
): Promise<{ ok: boolean; restoredFiles: string[]; message: string }> {
  const index = readBackupIndex();
  const target = index.find((b) => b.backupId === backupId);
  if (!target) {
    return { ok: false, restoredFiles: [], message: `ไม่พบข้อมูล Backup ID: ${backupId}` };
  }
  const archivePath = resolveConfinedPath(BACKUPS_DIR, path.basename(target.fileName));
  if (!fs.existsSync(archivePath)) {
    return { ok: false, restoredFiles: [], message: 'ไม่พบไฟล์สำรองข้อมูลบนเซิร์ฟเวอร์' };
  }

  const restoredFiles: string[] = [];
  await tar.extract({
    file: archivePath,
    cwd: APP_ROOT,
    filter: (entryPath) => {
      const rel = normalizeUnixRelPath(entryPath);
      if (!rel || rel.endsWith('.meta.json')) return false;
      try {
        resolveConfinedPath(APP_ROOT, rel);
        restoredFiles.push(rel);
        return true;
      } catch {
        return false;
      }
    },
  });

  appendUpdateLog({
    category: 'deployment',
    level: 'success',
    action: 'RESTORE_BACKUP',
    actor,
    detail: `กู้คืนไฟล์จากสำรอง ${backupId} จำนวน ${restoredFiles.length} ไฟล์`,
  });

  return {
    ok: true,
    restoredFiles,
    message: `กู้คืนข้อมูลจาก ${backupId} สำเร็จ (${restoredFiles.length} ไฟล์)`,
  };
}
