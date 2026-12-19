import { execFile } from 'child_process';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import * as tar from 'tar';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  ensureSmartUpdateDirs,
  releaseUpdateLock,
  restorePreUpdateBackup,
  setProgressOwner,
  updateProgress,
} from './backupAndLock';
import { buildFileDiffFromBuffers, readFileBufferSafe } from './diffEngine';
import {
  APP_ROOT,
  classifyFileCategory,
  computeBufferSha256,
  computeFileSha256,
  decryptSecretValue,
  type EncryptedSecretRecord,
  encryptSecretValue,
  formatBangkokDateTime,
  isDisallowedExecutableForStatic,
  isProtectedPath,
  KEYS_DIR,
  maskSecret,
  normalizeUnixRelPath,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
} from './security';
import { writeAtomicConfinedFile } from './workspaceManager';
import { mysqlDeleteConfig, mysqlGetConfig, mysqlSaveConfig } from './mysqlStore';
import type {
  FileDiffResult,
  GitHubAccessibleRepoItem,
  GitHubAccessibleReposResult,
  GitHubCommitItem,
  GitHubCommitListResult,
  GitHubDiffPreviewItem,
  GitHubPublicStatus,
  GitHubRepoConfig,
  GitHubSourceMode,
  GitHubStagedPreview,
  SmartUpdateContext,
  UpdateFileCategory,
  UpdateProgressStep,
} from './types';

const GITHUB_CONFIG_FILE = path.join(SMART_UPDATES_ROOT, 'config', 'github-repo.json');
const GITHUB_TOKEN_ENC_FILE = path.join(KEYS_DIR, 'github-token.enc.json');
const GITHUB_STAGING_DIR = path.join(SMART_UPDATES_ROOT, 'staging', 'github');
const MAX_TARBALL_BYTES = 60 * 1024 * 1024;
const GITHUB_API_BASE = 'https://api.github.com';

const ALLOWED_GITHUB_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export const githubStatusEmitter = new EventEmitter();
githubStatusEmitter.setMaxListeners(50);

const DEFAULT_CONFIG: GitHubRepoConfig = {
  enabled: false,
  repo: '',
  owner: '',
  name: '',
  branch: 'main',
  sourceMode: 'branch',
  releaseTag: '',
  subPath: '',
  includeCore: false,
  autoDeployOnCheck: false,
  lastCheckedAt: null,
  lastRemoteCommitSha: null,
  lastRemoteCommitMessage: null,
  lastRemoteCommitDate: null,
  lastRemoteAuthor: null,
  lastRemoteReleaseTag: null,
  lastSyncedCommitSha: null,
  lastSyncedReleaseTag: null,
  lastSyncedAt: null,
  lastRepoVisibility: 'unknown',
  lastError: null,
};

let cachedEncryptedTokenRecord: EncryptedSecretRecord | null = null;
let cachedRepoConfig: GitHubRepoConfig | null = null;
let preferMemoryRepoConfig = false;
let preferMemoryToken = false;
let mysqlHydratePromise: Promise<void> | null = null;
let registeredSmartUpdateCtx: SmartUpdateContext | null = null;

export function registerGithubContext(ctx: SmartUpdateContext): void {
  registeredSmartUpdateCtx = ctx;
}

const SERVER_CORE_BOOTSTRAP_FILES = new Set([
  'server.ts',
  'server.js',
  'app.js',
  'index.js',
  'package.json',
  'ecosystem.config.cjs',
  'deploy/ecosystem.config.cjs',
]);

function isSmartUpdateEnginePath(relPath: string): boolean {
  return normalizeUnixRelPath(relPath).toLowerCase().startsWith('src/smartupdate/');
}

function isServerBootstrapPath(relPath: string): boolean {
  return SERVER_CORE_BOOTSTRAP_FILES.has(normalizeUnixRelPath(relPath).toLowerCase());
}

function isPermissionError(err: any): boolean {
  const code = String(err?.code || '');
  return code === 'EACCES' || code === 'EPERM' || code === 'EROFS';
}

function formatPermissionErrorMessage(err: any, targetPath: string): string {
  const dir = path.dirname(targetPath);
  if (isPermissionError(err)) {
    return `ไม่มีสิทธิ์เขียนไฟล์ใน "${dir}" (${err?.code || 'EACCES'}) — กรุณาปรับสิทธิ์โฟลเดอร์ smart-updates บนเซิร์ฟเวอร์ให้ Node.js เขียนได้ (เช่น chown -R <user>:<group> smart-updates && chmod -R u+rwX smart-updates)`;
  }
  return err?.message || `ไม่สามารถเขียนไฟล์ "${targetPath}" ได้`;
}

function ensureGithubDirs(): void {
  ensureSmartUpdateDirs();
  for (const dir of [path.dirname(GITHUB_CONFIG_FILE), KEYS_DIR, GITHUB_STAGING_DIR]) {
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch (err: any) {
      if (!isPermissionError(err)) {
        console.warn(`⚠️ [SmartUpdate] mkdir skipped for ${dir}:`, err?.message || err);
      }
    }
  }
}

function writeFileAtomicWithCleanup(filePath: string, data: string, mode?: number): void {
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmp, data, mode ? { mode } : 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export async function hydrateGithubStateFromMysqlIfNeeded(): Promise<void> {
  if (mysqlHydratePromise) return mysqlHydratePromise;
  mysqlHydratePromise = (async () => {
    try {
      let canReadDiskConfig = false;
      try {
        if (fs.existsSync(GITHUB_CONFIG_FILE)) {
          fs.accessSync(GITHUB_CONFIG_FILE, fs.constants.R_OK);
          canReadDiskConfig = true;
        }
      } catch {
        canReadDiskConfig = false;
      }
      if (!canReadDiskConfig) {
        const remoteCfg = await mysqlGetConfig<Partial<GitHubRepoConfig>>('github_repo');
        if (remoteCfg && typeof remoteCfg === 'object') {
          cachedRepoConfig = { ...DEFAULT_CONFIG, ...remoteCfg };
        }
      }

      let canReadDiskToken = false;
      try {
        if (fs.existsSync(GITHUB_TOKEN_ENC_FILE)) {
          fs.accessSync(GITHUB_TOKEN_ENC_FILE, fs.constants.R_OK);
          canReadDiskToken = true;
        }
      } catch {
        canReadDiskToken = false;
      }
      if (!canReadDiskToken && !cachedEncryptedTokenRecord) {
        const remoteTok = await mysqlGetConfig<EncryptedSecretRecord>('github_token_enc');
        if (remoteTok && remoteTok.ciphertext) {
          cachedEncryptedTokenRecord = remoteTok;
        }
      }
    } catch {
      // ignore
    } finally {
      mysqlHydratePromise = null;
    }
  })();
  return mysqlHydratePromise;
}

export function loadGithubRepoConfig(): GitHubRepoConfig {
  ensureGithubDirs();
  if (preferMemoryRepoConfig && cachedRepoConfig) {
    return { ...DEFAULT_CONFIG, ...cachedRepoConfig };
  }
  try {
    if (fs.existsSync(GITHUB_CONFIG_FILE)) {
      const diskCfg = { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(GITHUB_CONFIG_FILE, 'utf8')) };
      cachedRepoConfig = diskCfg;
      return diskCfg;
    }
  } catch {
    // ignore corrupt/unreadable config
  }
  return cachedRepoConfig ? { ...DEFAULT_CONFIG, ...cachedRepoConfig } : { ...DEFAULT_CONFIG };
}

function clearLatestPreviewCache(): void {
  try {
    const metaFile = getLatestPreviewMetaFile();
    if (fs.existsSync(metaFile)) fs.unlinkSync(metaFile);
  } catch {
    // ignore cleanup errors
  }
}

function pruneOldGithubStagingDirs(keepLatest = 3, protectStagingId?: string): void {
  try {
    if (!fs.existsSync(GITHUB_STAGING_DIR)) return;
    const dirs = fs
      .readdirSync(GITHUB_STAGING_DIR, { withFileTypes: true })
      .filter((ent) => ent.isDirectory() && ent.name.startsWith('gh-'))
      .map((ent) => {
        const full = path.join(GITHUB_STAGING_DIR, ent.name);
        let mtime = 0;
        try {
          mtime = fs.statSync(full).mtimeMs;
        } catch {
          mtime = 0;
        }
        return { name: ent.name, full, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);

    let kept = 0;
    for (const d of dirs) {
      if (protectStagingId && d.name === protectStagingId) {
        kept++;
        continue;
      }
      if (kept < keepLatest) {
        kept++;
        continue;
      }
      try {
        fs.rmSync(d.full, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
    }
  } catch {
    // ignore pruning failure
  }
}

export async function runProjectBuild(options?: {
  actor?: string;
  timeoutMs?: number;
  parentJobId?: string;
  mode?: 'frontend' | 'full';
}): Promise<{
  ok: boolean;
  mode: 'frontend' | 'full';
  durationMs: number;
  outputSummary: string;
  errorDetail?: string;
  distIndexExists: boolean;
  distServerExists: boolean;
}> {
  const actor = options?.actor || 'admin';
  const mode: 'frontend' | 'full' = options?.mode === 'frontend' ? 'frontend' : 'full';
  const timeoutMs = Math.max(30_000, Math.min(300_000, options?.timeoutMs || 180_000));
  const startedAt = Date.now();
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const localVite = path.join(
    APP_ROOT,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vite.cmd' : 'vite'
  );
  const useFastVite = mode === 'frontend' && fs.existsSync(localVite);
  const cmd = useFastVite ? localVite : npmBin;
  const args = useFastVite ? ['build'] : ['run', 'build'];

  const result = await new Promise<{ ok: boolean; stdout: string; stderr: string; errMsg?: string }>((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd: APP_ROOT,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, CI: 'true' },
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          errMsg: err ? (err.killed ? `Build หมดเวลา (${Math.round(timeoutMs / 1000)} วินาที)` : err.message) : undefined,
        });
      }
    );
  });

  const durationMs = Date.now() - startedAt;
  const distIndexExists = fs.existsSync(path.join(APP_ROOT, 'dist', 'index.html'));
  const distServerExists = fs.existsSync(path.join(APP_ROOT, 'dist', 'server.cjs'));

  const tailLines = (txt: string, maxLines = 14) =>
    txt
      .split('\n')
      .map((l) => l.trimEnd())
      .filter(Boolean)
      .slice(-maxLines)
      .join('\n');

  if (result.ok && distIndexExists) {
    const secs = (durationMs / 1000).toFixed(1);
    const label = useFastVite ? 'Build หน้าเว็บ (Vite)' : 'Build ระบบทั้งหมด';
    const summary = `${label} สำเร็จใน ${secs} วินาที (${useFastVite ? 'มีผลทันทีโดยไม่ต้องรีสตาร์ท Node.js' : `dist/index.html${distServerExists ? ' + dist/server.cjs' : ''} พร้อมใช้งาน`})`;
    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'PROJECT_BUILD_SUCCESS',
      actor,
      detail: summary,
    });
    return { ok: true, mode, durationMs, outputSummary: summary, distIndexExists, distServerExists };
  }

  const errDetail = tailLines(result.stderr || result.stdout || result.errMsg || 'ไม่ทราบสาเหตุ');
  const summary = result.errMsg || (!distIndexExists ? 'ไม่พบไฟล์ dist/index.html หลัง Build' : 'Build ไม่สำเร็จ');
  appendUpdateLog({
    category: 'error',
    level: 'error',
    action: 'PROJECT_BUILD_FAILED',
    actor,
    detail: `${summary}: ${errDetail.slice(0, 600)}`,
  });
  return {
    ok: false,
    mode,
    durationMs,
    outputSummary: summary,
    errorDetail: errDetail,
    distIndexExists,
    distServerExists,
  };
}

export function triggerPassengerReload(actor = 'admin'): { ok: boolean; restartFile: string; message: string } {
  const tmpDir = path.join(APP_ROOT, 'tmp');
  const restartFile = path.join(tmpDir, 'restart.txt');
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(restartFile, `${new Date().toISOString()} by ${actor}\n`, 'utf8');
    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'SERVER_RELOAD_TRIGGERED',
      actor,
      detail: 'อัปเดต tmp/restart.txt เพื่อสั่งรีสตาร์ท Node.js (Passenger/Plesk)',
    });
    return {
      ok: true,
      restartFile: 'tmp/restart.txt',
      message: 'สั่งรีโหลด Node.js ผ่าน tmp/restart.txt เรียบร้อยแล้ว (Passenger/Plesk จะโหลดเวอร์ชันใหม่ในคำขอถัดไป)',
    };
  } catch (err: any) {
    return {
      ok: false,
      restartFile: 'tmp/restart.txt',
      message: `ไม่สามารถสร้าง tmp/restart.txt ได้ (${err?.code || err?.message || 'error'}) กรุณารีสตาร์ท Node.js ผ่าน Plesk หรือ PM2 ด้วยตนเอง`,
    };
  }
}

function saveGithubRepoConfig(patch: Partial<GitHubRepoConfig>): GitHubRepoConfig {
  ensureGithubDirs();
  const next: GitHubRepoConfig = { ...loadGithubRepoConfig(), ...patch };
  cachedRepoConfig = next;
  try {
    writeFileAtomicWithCleanup(GITHUB_CONFIG_FILE, JSON.stringify(next, null, 2));
    preferMemoryRepoConfig = false;
  } catch (err: any) {
    preferMemoryRepoConfig = true;
    console.warn('⚠️ [SmartUpdate] Config disk write failed, using MySQL/memory:', formatPermissionErrorMessage(err, GITHUB_CONFIG_FILE));
  }
  void mysqlSaveConfig('github_repo', next, 'admin');
  return next;
}

async function saveGithubRepoConfigAsync(patch: Partial<GitHubRepoConfig>): Promise<GitHubRepoConfig> {
  ensureGithubDirs();
  const next: GitHubRepoConfig = { ...loadGithubRepoConfig(), ...patch };
  cachedRepoConfig = next;
  try {
    writeFileAtomicWithCleanup(GITHUB_CONFIG_FILE, JSON.stringify(next, null, 2));
    preferMemoryRepoConfig = false;
  } catch (err: any) {
    preferMemoryRepoConfig = true;
    console.warn('⚠️ [SmartUpdate] Config disk write failed, using MySQL/memory:', formatPermissionErrorMessage(err, GITHUB_CONFIG_FILE));
  }
  await mysqlSaveConfig('github_repo', next, 'admin');
  return next;
}

async function saveEncryptedGithubToken(plainToken: string): Promise<{ savedToDisk: boolean; savedToMysql: boolean; warning?: string }> {
  ensureGithubDirs();
  const rec = encryptSecretValue(plainToken.trim());
  cachedEncryptedTokenRecord = rec;

  // Save encrypted record to MySQL first so read-only keys/ directory does not lose the token
  const savedToMysql = await mysqlSaveConfig('github_token_enc', rec, 'admin');

  let savedToDisk = false;
  let diskError: any = null;
  try {
    writeFileAtomicWithCleanup(GITHUB_TOKEN_ENC_FILE, JSON.stringify(rec, null, 2), 0o600);
    savedToDisk = true;
    preferMemoryToken = false;
  } catch (err: any) {
    diskError = err;
    preferMemoryToken = true;
  }

  if (!savedToDisk && !savedToMysql) {
    throw new Error(formatPermissionErrorMessage(diskError, GITHUB_TOKEN_ENC_FILE));
  }

  if (!savedToDisk && savedToMysql) {
    return {
      savedToDisk: false,
      savedToMysql: true,
      warning: `บันทึก Token แบบเข้ารหัสไว้ในฐานข้อมูล MySQL แล้ว (แต่ไม่สามารถเขียนไฟล์ลง "${KEYS_DIR}" ได้เนื่องจาก ${diskError?.code || 'EACCES'} — แนะนำให้ปรับสิทธิ์โฟลเดอร์ smart-updates บนเซิร์ฟเวอร์)`,
    };
  }

  return { savedToDisk: true, savedToMysql };
}

export function clearSavedGithubToken(): void {
  cachedEncryptedTokenRecord = null;
  preferMemoryToken = true;
  try {
    if (fs.existsSync(GITHUB_TOKEN_ENC_FILE)) {
      fs.unlinkSync(GITHUB_TOKEN_ENC_FILE);
      preferMemoryToken = false;
    }
  } catch {
    // ignore
  }
  void mysqlDeleteConfig('github_token_enc');
}

function getEffectiveGithubToken(override?: string): { token: string | null; source: 'input' | 'saved' | 'env' | 'none' } {
  if (override && override.trim().length > 0) {
    return { token: override.trim(), source: 'input' };
  }
  if (preferMemoryToken && cachedEncryptedTokenRecord) {
    try {
      const decrypted = decryptSecretValue(cachedEncryptedTokenRecord);
      if (decrypted) return { token: decrypted, source: 'saved' };
    } catch {
      // fallback to disk/env
    }
  }
  if (!preferMemoryToken) {
    try {
      if (fs.existsSync(GITHUB_TOKEN_ENC_FILE)) {
        const rec = JSON.parse(fs.readFileSync(GITHUB_TOKEN_ENC_FILE, 'utf8')) as EncryptedSecretRecord;
        const decrypted = decryptSecretValue(rec);
        if (decrypted) {
          cachedEncryptedTokenRecord = rec;
          return { token: decrypted, source: 'saved' };
        }
      }
    } catch {
      // fallback to cached/env
    }
  }
  if (cachedEncryptedTokenRecord) {
    try {
      const decrypted = decryptSecretValue(cachedEncryptedTokenRecord);
      if (decrypted) return { token: decrypted, source: 'saved' };
    } catch {
      // fallback to env
    }
  }
  const envToken = String(process.env.GITHUB_TOKEN || process.env.SMART_UPDATE_GITHUB_TOKEN || '').trim();
  if (envToken) return { token: envToken, source: 'env' };
  return { token: null, source: 'none' };
}

export function getGithubPublicStatus(): GitHubPublicStatus {
  const cfg = loadGithubRepoConfig();
  const { token, source } = getEffectiveGithubToken();
  const hasPendingUpdate = Boolean(
    cfg.enabled &&
      cfg.repo &&
      cfg.lastRemoteCommitSha &&
      cfg.lastRemoteCommitSha !== cfg.lastSyncedCommitSha
  );
  return {
    ...cfg,
    hasToken: Boolean(token),
    tokenSource: source === 'input' ? 'saved' : source,
    tokenMasked: token ? maskSecret(token) : null,
    hasPendingUpdate,
  };
}

export function emitGithubStatusChange(reason = 'update'): GitHubPublicStatus {
  const status = getGithubPublicStatus();
  githubStatusEmitter.emit('status', { reason, status });
  return status;
}

export function parseGithubRepoInput(rawInput: string): { owner: string; name: string; repo: string } | null {
  // Strip invisible Unicode chars (zero-width spaces, BOM, bidi marks, NBSP, etc.) common when pasting from mobile/chat apps
  let clean = String(rawInput || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00A0]/g, '')
    .trim();
  if (!clean) return null;

  clean = clean.split('?')[0].split('#')[0].trim();
  clean = clean.replace(/^ssh:\/\/git@(www\.)?github\.com\//i, '');
  clean = clean.replace(/^git@(www\.)?github\.com:/i, '');
  clean = clean.replace(/^https?:\/\/(www\.)?github\.com\//i, '');
  clean = clean.replace(/^(www\.)?github\.com\//i, '');
  clean = clean.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');

  const parts = clean.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const name = parts[1].replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(name)) return null;
  if (owner === '.' || owner === '..' || name === '.' || name === '..') return null;
  return { owner, name, repo: `${owner}/${name}` };
}

async function safeGithubFetch(
  url: string,
  token: string | null,
  accept = 'application/vnd.github+json',
  maxRedirects = 4,
  timeoutMs = 20_000
): Promise<Response> {
  let currentUrl = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:' || !ALLOWED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error(`ไม่อนุญาตให้เชื่อมต่อไปยังโฮสต์ภายนอก: ${parsed.hostname}`);
    }
    const headers: Record<string, string> = {
      'User-Agent': 'EDMS-Saraban-SmartUpdate/3.0',
      Accept: accept,
    };
    if (token && parsed.hostname.toLowerCase() === 'api.github.com') {
      headers.Authorization = `Bearer ${token}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(currentUrl, { headers, redirect: 'manual', signal: controller.signal });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(`เชื่อมต่อ GitHub API หมดเวลา (${Math.round(timeoutMs / 1000)} วินาที) กรุณาลองใหม่อีกครั้ง`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('GitHub redirect ไม่มี Location header');
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('GitHub redirect เกินจำนวนที่กำหนด');
}

async function describeGithubHttpError(res: Response, context: string): Promise<string> {
  let apiMessage = '';
  try {
    const body = (await res.json()) as any;
    apiMessage = String(body?.message || '');
  } catch {
    // ignore non-JSON body
  }
  const acceptedPerms = res.headers.get('x-accepted-github-permissions') || '';
  const rateRemaining = res.headers.get('x-ratelimit-remaining');

  if (res.status === 401) {
    return `${context}: GitHub Personal Access Token ไม่ถูกต้องหรือหมดอายุ`;
  }
  if (res.status === 403) {
    if (rateRemaining === '0' || /rate limit/i.test(apiMessage)) {
      return `${context}: เกินขีดจำกัดคำขอ GitHub API (Rate Limit) กรุณารอสักครู่หรือใช้ Token`;
    }
    if (/resource not accessible by personal access token/i.test(apiMessage) || acceptedPerms.includes('contents')) {
      const permHint = acceptedPerms ? ` (${acceptedPerms})` : ' (Contents: Read-only)';
      return `${context} (HTTP 403): Token ไม่มีสิทธิ์อ่านซอร์สโค้ด กรุณาแก้ไข Fine-grained Token ใน GitHub ให้เปิด Repository permissions → Contents: Read-only${permHint} หรือใช้ Classic Token ที่ติ๊ก scope "repo"`;
    }
    return `${context} (HTTP 403)${apiMessage ? `: ${apiMessage}` : ' — Token ไม่มีสิทธิ์เข้าถึง'}`;
  }
  if (res.status === 404) {
    return `${context} (HTTP 404): ไม่พบ Repository/Branch หรือ Token ไม่มีสิทธิ์เข้าถึง`;
  }
  return `${context} (HTTP ${res.status})${apiMessage ? `: ${apiMessage}` : ''}`;
}

export async function listAccessibleGithubRepositories(overrideToken?: string): Promise<GitHubAccessibleReposResult> {
  const { token, source } = getEffectiveGithubToken(overrideToken);
  if (!token) {
    return {
      ok: false,
      account: null,
      accessScope: 'empty',
      tokenSource: 'saved',
      totalCount: 0,
      privateCount: 0,
      publicCount: 0,
      repos: [],
      message: 'กรุณาระบุ GitHub Personal Access Token เพื่อค้นหา Repository ส่วนตัวและสาธารณะ',
    };
  }

  let userRes: Response;
  let repoRes: Response;
  try {
    userRes = await safeGithubFetch(`${GITHUB_API_BASE}/user`, token);
    if (!userRes.ok) {
      return {
        ok: false,
        account: null,
        accessScope: 'empty',
        tokenSource: source === 'none' ? 'saved' : source,
        totalCount: 0,
        privateCount: 0,
        publicCount: 0,
        repos: [],
        message: await describeGithubHttpError(userRes, 'ไม่สามารถตรวจสอบ GitHub Token ได้'),
      };
    }
    const userJson = (await userRes.json()) as any;
    repoRes = await safeGithubFetch(`${GITHUB_API_BASE}/user/repos?per_page=100&sort=updated`, token);
    if (!repoRes.ok) {
      return {
        ok: false,
        account: { login: userJson.login, name: userJson.name || userJson.login, avatarUrl: userJson.avatar_url || null },
        accessScope: 'empty',
        tokenSource: source === 'none' ? 'saved' : source,
        totalCount: 0,
        privateCount: 0,
        publicCount: 0,
        repos: [],
        message: await describeGithubHttpError(repoRes, 'ดึงรายการ Repository ไม่สำเร็จ'),
      };
    }
    const rawList = (await repoRes.json()) as any[];
    const repos: GitHubAccessibleRepoItem[] = (Array.isArray(rawList) ? rawList : []).map((r) => ({
      fullName: r.full_name,
      owner: r.owner?.login || '',
      name: r.name,
      private: Boolean(r.private),
      visibility: r.private ? 'private' : 'public',
      defaultBranch: r.default_branch || 'main',
      description: r.description || '',
      updatedAt: r.updated_at || '',
      htmlUrl: r.html_url || '',
    }));
    const privateCount = repos.filter((r) => r.private).length;
    return {
      ok: true,
      account: { login: userJson.login, name: userJson.name || userJson.login, avatarUrl: userJson.avatar_url || null },
      accessScope: privateCount > 0 ? 'all_or_selected' : 'public_only',
      tokenSource: source === 'none' ? 'saved' : source,
      totalCount: repos.length,
      privateCount,
      publicCount: repos.length - privateCount,
      repos,
      message: `พบ Repository ทั้งหมด ${repos.length} รายการ`,
    };
  } catch (err: any) {
    return {
      ok: false,
      account: null,
      accessScope: 'empty',
      tokenSource: source === 'none' ? 'saved' : source,
      totalCount: 0,
      privateCount: 0,
      publicCount: 0,
      repos: [],
      message: err?.message || 'ไม่สามารถเชื่อมต่อกับ GitHub API ได้',
    };
  }
}

export async function configureAndTestGithubRepo(options: {
  repo: string;
  branch?: string;
  sourceMode?: GitHubSourceMode;
  releaseTag?: string;
  subPath?: string;
  token?: string;
  clearToken?: boolean;
  includeCore?: boolean;
  actor: string;
}): Promise<{ ok: boolean; status: GitHubPublicStatus; message: string }> {
  const parsed = parseGithubRepoInput(options.repo);
  if (!parsed) {
    return {
      ok: false,
      status: getGithubPublicStatus(),
      message: 'รูปแบบ Repository ไม่ถูกต้อง (ตัวอย่างที่ถูกต้อง: owner/repo หรือ https://github.com/owner/repo)',
    };
  }

  if (options.clearToken) clearSavedGithubToken();
  const { token } = getEffectiveGithubToken(options.token);
  let res: Response;
  try {
    res = await safeGithubFetch(`${GITHUB_API_BASE}/repos/${parsed.owner}/${parsed.name}`, token);
  } catch (err: any) {
    const errText = err?.message || 'ไม่สามารถเชื่อมต่อกับ GitHub API ได้';
    saveGithubRepoConfig({ lastError: errText });
    return { ok: false, status: getGithubPublicStatus(), message: errText };
  }
  if (!res.ok) {
    const errText =
      res.status === 404
        ? 'ไม่พบ Repository หรือ Token ไม่มีสิทธิ์เข้าถึง'
        : res.status === 401
        ? 'GitHub Personal Access Token ไม่ถูกต้องหรือหมดอายุ'
        : `เชื่อมต่อ GitHub ไม่สำเร็จ (HTTP ${res.status})`;
    saveGithubRepoConfig({ lastError: errText });
    return { ok: false, status: getGithubPublicStatus(), message: errText };
  }
  const repoJson = (await res.json()) as any;
  let tokenWarning: string | undefined;
  if (options.token && options.token.trim().length > 0 && !options.token.includes('••••')) {
    try {
      const savedToken = await saveEncryptedGithubToken(options.token.trim());
      tokenWarning = savedToken.warning;
    } catch (err: any) {
      const msg = err?.message || 'ไม่สามารถบันทึก GitHub Token ได้';
      saveGithubRepoConfig({ lastError: msg });
      return { ok: false, status: getGithubPublicStatus(), message: msg };
    }
  }

  const branch = (options.branch || repoJson.default_branch || 'main').trim();
  const sourceMode: GitHubSourceMode = options.sourceMode === 'release' ? 'release' : 'branch';
  const releaseTag = String(options.releaseTag || '').trim();
  const subPath = options.subPath ? normalizeUnixRelPath(options.subPath) : '';

  const prevCfg = loadGithubRepoConfig();
  const isRepoChanged = Boolean(prevCfg.repo && prevCfg.repo.toLowerCase() !== parsed.repo.toLowerCase());
  const isTargetChanged =
    isRepoChanged ||
    prevCfg.branch !== branch ||
    prevCfg.sourceMode !== sourceMode ||
    prevCfg.releaseTag !== releaseTag ||
    prevCfg.subPath !== subPath;

  if (isTargetChanged) {
    clearLatestPreviewCache();
  }

  await saveGithubRepoConfigAsync({
    enabled: true,
    repo: parsed.repo,
    owner: parsed.owner,
    name: parsed.name,
    branch,
    sourceMode,
    releaseTag,
    subPath,
    includeCore: Boolean(options.includeCore),
    lastRepoVisibility: repoJson.private ? 'private' : 'public',
    lastError: null,
    ...(isTargetChanged
      ? {
          lastRemoteCommitSha: null,
          lastRemoteCommitMessage: null,
          lastRemoteAuthor: null,
          lastRemoteCommitDate: null,
          lastRemoteReleaseTag: null,
        }
      : {}),
    ...(isRepoChanged
      ? {
          lastSyncedCommitSha: null,
          lastSyncedReleaseTag: null,
          lastSyncedAt: null,
        }
      : {}),
  });

  const checkResult = await checkGithubRemoteUpdates(options.actor);
  appendUpdateLog({
    category: 'update',
    level: checkResult.ok ? 'success' : 'warn',
    action: checkResult.ok ? 'GITHUB_CONNECTED' : 'GITHUB_CONNECTED_PARTIAL',
    actor: options.actor,
    detail: checkResult.ok
      ? `เชื่อมต่อ GitHub ${parsed.repo} (${sourceMode === 'release' ? options.releaseTag || 'latest release' : branch}) สำเร็จ`
      : `พบ Repository ${parsed.repo} แต่ตรวจสอบโค้ดไม่สำเร็จ: ${checkResult.message}`,
  });
  const status = emitGithubStatusChange('connected');
  if (!checkResult.ok) {
    return {
      ok: false,
      status,
      message: `พบ Repository ${parsed.repo} แล้ว แต่ไม่สามารถอ่านโค้ดได้ — ${checkResult.message}${tokenWarning ? ` (${tokenWarning})` : ''}`,
    };
  }
  return {
    ok: true,
    status,
    message: `เชื่อมต่อ ${parsed.repo} สำเร็จ (${checkResult.message})${tokenWarning ? ` — ${tokenWarning}` : ''}`,
  };
}

export async function checkGithubRemoteUpdates(actor = 'admin'): Promise<{
  ok: boolean;
  hasUpdate: boolean;
  status: GitHubPublicStatus;
  message: string;
}> {
  const cfg = loadGithubRepoConfig();
  if (!cfg.enabled || !cfg.repo) {
    return { ok: false, hasUpdate: false, status: getGithubPublicStatus(), message: 'ยังไม่ได้เชื่อมต่อ GitHub Repository' };
  }
  const jobId = `gh-check-${Date.now().toString(36)}`;
  setProgressOwner(jobId);
  const nowStr = formatBangkokDateTime();
  const makeCheckSteps = (
    s1: UpdateProgressStep['status'],
    s2: UpdateProgressStep['status'],
    s3: UpdateProgressStep['status'],
    d1?: string,
    d2?: string,
    d3?: string
  ): UpdateProgressStep[] => [
    { id: 'db', title: '1. ซิงค์ฐานข้อมูล', subtitle: 'ตรวจสอบการตั้งค่าล่าสุด', status: s1, detail: d1 || null },
    { id: 'api', title: '2. ดึง GitHub API', subtitle: 'เชื่อมต่อข้อมูลจากรีโมท', status: s2, detail: d2 || null },
    { id: 'sha', title: '3. เทียบ SHA & บันทึก', subtitle: 'อัปเดตสถานะ Commit ล่าสุด', status: s3, detail: d3 || null },
  ];

  updateProgress(
    {
      active: true,
      jobId,
      mode: 'github',
      operation: 'github-check',
      stage: 'locking',
      percent: 15,
      title: 'ตรวจ Commit ใหม่บน GitHub',
      subtitle: 'กำลังตรวจสอบการตั้งค่าและเชื่อมต่อรีโมท...',
      repoName: cfg.repo,
      commitSha: cfg.lastRemoteCommitSha || null,
      resultHeadline: null,
      resultDetail: null,
      message: `กำลังตรวจสอบ ${cfg.repo}...`,
      steps: makeCheckSteps('running', 'pending', 'pending', `กำลังโหลดการตั้งค่าของ ${cfg.repo} (${cfg.sourceMode === 'release' ? 'Release' : cfg.branch || 'main'})`),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    },
    jobId
  );

  const { token } = getEffectiveGithubToken();
  const step1Detail = `Repository: ${cfg.repo} · โหมด: ${cfg.sourceMode === 'release' ? `Release (${cfg.releaseTag || 'latest'})` : `Branch (${cfg.branch || 'main'})`} · Token: ${token ? 'พร้อมใช้งาน' : 'ไม่พบ (Public Only)'}`;

  updateProgress(
    {
      stage: 'downloading',
      percent: 45,
      downloadProgress: 40,
      message: `กำลังดึงข้อมูลล่าสุดจาก GitHub API (${cfg.repo})...`,
      steps: makeCheckSteps('completed', 'running', 'pending', step1Detail, `เรียก GitHub API เพื่อดึงข้อมูล ${cfg.sourceMode === 'release' ? 'Release' : `Branch ${cfg.branch || 'main'}`}`),
    },
    jobId
  );

  try {
    let sha = '';
    let message = '';
    let author = '';
    let commitDate = '';
    let releaseTag: string | null = null;

    if (cfg.sourceMode === 'release') {
      const endpoint = cfg.releaseTag
        ? `${GITHUB_API_BASE}/repos/${cfg.owner}/${cfg.name}/releases/tags/${encodeURIComponent(cfg.releaseTag)}`
        : `${GITHUB_API_BASE}/repos/${cfg.owner}/${cfg.name}/releases/latest`;
      const relRes = await safeGithubFetch(endpoint, token);
      if (!relRes.ok) {
        const msg = await describeGithubHttpError(relRes, 'ตรวจสอบ GitHub Release ไม่สำเร็จ');
        saveGithubRepoConfig({ lastCheckedAt: nowStr, lastError: msg });
        updateProgress(
          {
            active: false,
            stage: 'failed',
            percent: 100,
            subtitle: 'ไม่สามารถดึงข้อมูลจาก GitHub ได้',
            resultHeadline: 'ตรวจสอบ GitHub Release ไม่สำเร็จ',
            resultDetail: msg,
            message: msg,
            error: msg,
            steps: makeCheckSteps('completed', 'failed', 'pending', step1Detail, msg),
            finishedAt: new Date().toISOString(),
          },
          jobId
        );
        return { ok: false, hasUpdate: false, status: emitGithubStatusChange('error'), message: msg };
      }
      const relJson = (await relRes.json()) as any;
      releaseTag = relJson.tag_name || null;
      message = relJson.name || relJson.body?.slice(0, 120) || releaseTag || '';
      author = relJson.author?.login || '';
      commitDate = relJson.published_at || relJson.created_at || '';
      if (releaseTag) {
        const refRes = await safeGithubFetch(`${GITHUB_API_BASE}/repos/${cfg.owner}/${cfg.name}/commits/${encodeURIComponent(releaseTag)}`, token);
        if (refRes.ok) {
          const refJson = (await refRes.json()) as any;
          sha = refJson.sha || '';
        }
      }
      if (!sha) sha = releaseTag || '';
    } else {
      const commitRes = await safeGithubFetch(
        `${GITHUB_API_BASE}/repos/${cfg.owner}/${cfg.name}/commits/${encodeURIComponent(cfg.branch || 'main')}`,
        token
      );
      if (!commitRes.ok) {
        const msg = await describeGithubHttpError(commitRes, `ตรวจสอบ GitHub Branch "${cfg.branch}" ไม่สำเร็จ`);
        saveGithubRepoConfig({ lastCheckedAt: nowStr, lastError: msg });
        updateProgress(
          {
            active: false,
            stage: 'failed',
            percent: 100,
            subtitle: 'ไม่สามารถดึงข้อมูลจาก GitHub ได้',
            resultHeadline: `ตรวจสอบ GitHub Branch "${cfg.branch}" ไม่สำเร็จ`,
            resultDetail: msg,
            message: msg,
            error: msg,
            steps: makeCheckSteps('completed', 'failed', 'pending', step1Detail, msg),
            finishedAt: new Date().toISOString(),
          },
          jobId
        );
        return { ok: false, hasUpdate: false, status: emitGithubStatusChange('error'), message: msg };
      }
      const c = (await commitRes.json()) as any;
      sha = c.sha || '';
      message = (c.commit?.message || '').split('\n')[0];
      author = c.commit?.author?.name || c.author?.login || '';
      commitDate = c.commit?.author?.date || '';
    }

    const shortSha = sha.slice(0, 7);
    const step2Detail = `ดึงสำเร็จ: ${shortSha}${author ? ` โดย ${author}` : ''}${commitDate ? ` (${commitDate.slice(0, 10)})` : ''}`;

    updateProgress(
      {
        stage: 'verifying',
        percent: 80,
        downloadProgress: 100,
        verificationProgress: 70,
        commitSha: sha || null,
        message: 'กำลังเปรียบเทียบ SHA และบันทึกสถานะ...',
        steps: makeCheckSteps(
          'completed',
          'completed',
          'running',
          step1Detail,
          step2Detail,
          `เทียบ Remote ${shortSha} กับ Local ${cfg.lastSyncedCommitSha ? cfg.lastSyncedCommitSha.slice(0, 7) : 'ยังไม่มีข้อมูล'}`
        ),
      },
      jobId
    );

    const updated = saveGithubRepoConfig({
      lastCheckedAt: nowStr,
      lastRemoteCommitSha: sha,
      lastRemoteCommitMessage: message,
      lastRemoteAuthor: author,
      lastRemoteCommitDate: commitDate,
      lastRemoteReleaseTag: releaseTag,
      lastError: null,
    });

    const hasUpdate = Boolean(sha && sha !== updated.lastSyncedCommitSha);
    const resultDetail = hasUpdate
      ? `พบ Commit ใหม่ ${shortSha} · ${message || 'มีการเปลี่ยนแปลงล่าสุดบน GitHub'}`
      : `โค้ดบนเครื่องตรงกับ Commit ล่าสุด ${shortSha} · ${message || 'ไม่มีการเปลี่ยนแปลงเพิ่มเติม'}`;
    const resultHeadline = hasUpdate
      ? `พบการอัปเดตใหม่บน GitHub (${shortSha}${message ? `: ${message}` : ''})`
      : `เป็นเวอร์ชันล่าสุดแล้ว (${shortSha}${message ? `: ${message}` : ''})`;
    const step3Detail = hasUpdate
      ? `Remote (${shortSha}) ต่างจากที่ใช้งานอยู่ (${updated.lastSyncedCommitSha ? updated.lastSyncedCommitSha.slice(0, 7) : 'ยังไม่เคยซิงค์'}) · บันทึกเมื่อ ${nowStr}`
      : `Remote (${shortSha}) ตรงกับที่ใช้งานอยู่บนเครื่อง · บันทึกเมื่อ ${nowStr}`;

    appendUpdateLog({
      category: 'update',
      level: 'info',
      action: 'GITHUB_CHECK',
      actor,
      detail: hasUpdate
        ? `พบการอัปเดตใหม่บน ${cfg.repo} (${shortSha}) — ${message}`
        : `ตรวจสอบ ${cfg.repo} แล้ว เป็นเวอร์ชันล่าสุด (${shortSha})`,
    });

    updateProgress(
      {
        active: false,
        stage: 'completed',
        percent: 100,
        downloadProgress: 100,
        verificationProgress: 100,
        healthCheckStatus: 'passed',
        subtitle: 'ตรวจสอบและเปรียบเทียบ Commit ล่าสุดเรียบร้อยแล้ว',
        resultHeadline,
        resultDetail,
        commitSha: sha || null,
        message: hasUpdate ? `พบคอมมิตใหม่ ${shortSha} บน GitHub` : 'โค้ดบนเครื่องตรงกับ GitHub ล่าสุดแล้ว',
        steps: makeCheckSteps('completed', 'completed', 'completed', step1Detail, step2Detail, step3Detail),
        finishedAt: new Date().toISOString(),
        error: null,
      },
      jobId
    );

    const status = emitGithubStatusChange('checked');
    return {
      ok: true,
      hasUpdate,
      status,
      message: hasUpdate ? `พบคอมมิตใหม่ ${shortSha} บน GitHub` : 'โค้ดบนเครื่องตรงกับ GitHub ล่าสุดแล้ว',
    };
  } catch (err: any) {
    const msg = err?.message || 'เกิดข้อผิดพลาดระหว่างเชื่อมต่อ GitHub';
    saveGithubRepoConfig({ lastCheckedAt: nowStr, lastError: msg });
    updateProgress(
      {
        active: false,
        stage: 'failed',
        percent: 100,
        subtitle: 'เกิดข้อผิดพลาดระหว่างตรวจสอบ GitHub',
        resultHeadline: 'ตรวจสอบ Commit ไม่สำเร็จ',
        resultDetail: msg,
        message: msg,
        error: msg,
        steps: makeCheckSteps('completed', 'failed', 'pending', step1Detail, msg),
        finishedAt: new Date().toISOString(),
      },
      jobId
    );
    return { ok: false, hasUpdate: false, status: emitGithubStatusChange('error'), message: msg };
  } finally {
    setProgressOwner(null);
  }
}

function getLatestPreviewMetaFile(): string {
  return path.join(GITHUB_STAGING_DIR, 'latest_preview.json');
}

export function getLatestGithubStagedPreview(): GitHubStagedPreview | null {
  try {
    const meta = getLatestPreviewMetaFile();
    if (!fs.existsSync(meta)) return null;
    return JSON.parse(fs.readFileSync(meta, 'utf8')) as GitHubStagedPreview;
  } catch {
    return null;
  }
}

function sanitizeGitRef(rawRef?: string | null): string | null {
  const ref = String(rawRef || '').trim();
  if (!ref) return null;
  if (ref.includes('..') || !/^[a-zA-Z0-9._/-]+$/.test(ref)) return null;
  return ref;
}

export async function listGithubCommits(options?: {
  branch?: string;
  limit?: number;
}): Promise<GitHubCommitListResult> {
  const cfg = loadGithubRepoConfig();
  if (!cfg.enabled || !cfg.repo) {
    return { ok: false, branch: '', commits: [], message: 'ยังไม่ได้เชื่อมต่อ GitHub Repository' };
  }
  const branch = sanitizeGitRef(options?.branch) || cfg.branch || 'main';
  const limit = Math.max(1, Math.min(30, Number(options?.limit) || 15));
  const { token } = getEffectiveGithubToken();

  try {
    const res = await safeGithubFetch(
      `${GITHUB_API_BASE}/repos/${cfg.owner}/${cfg.name}/commits?sha=${encodeURIComponent(branch)}&per_page=${limit}`,
      token
    );
    if (!res.ok) {
      return {
        ok: false,
        branch,
        commits: [],
        message: await describeGithubHttpError(res, `ดึงรายการ Commit ของ Branch "${branch}" ไม่สำเร็จ`),
      };
    }
    const raw = (await res.json()) as any[];
    const list = Array.isArray(raw) ? raw : [];
    const commits: GitHubCommitItem[] = list.map((c, idx) => {
      const sha = String(c?.sha || '');
      const fullMsg = String(c?.commit?.message || '');
      return {
        sha,
        shortSha: sha.slice(0, 7),
        message: fullMsg.split('\n')[0] || '(ไม่มีข้อความ Commit)',
        author: String(c?.commit?.author?.name || c?.author?.login || 'unknown'),
        authorAvatarUrl: c?.author?.avatar_url || null,
        date: String(c?.commit?.author?.date || ''),
        htmlUrl: String(c?.html_url || ''),
        isSynced: Boolean(cfg.lastSyncedCommitSha && sha && sha === cfg.lastSyncedCommitSha),
        isLatest: idx === 0,
      };
    });
    return {
      ok: true,
      branch,
      commits,
      message: `พบ ${commits.length} commits ล่าสุดบน ${branch}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      branch,
      commits: [],
      message: err?.message || 'ไม่สามารถดึงรายการ Commit จาก GitHub ได้',
    };
  }
}

export async function stageGithubRepositoryPreview(
  actor = 'admin',
  targetRef?: string,
  options?: { parentJobId?: string }
): Promise<{
  ok: boolean;
  preview?: GitHubStagedPreview;
  message: string;
}> {
  ensureGithubDirs();
  const cfg = loadGithubRepoConfig();
  if (!cfg.enabled || !cfg.repo) {
    return { ok: false, message: 'ยังไม่ได้เชื่อมต่อ GitHub Repository' };
  }

  const requestedRef = targetRef ? sanitizeGitRef(targetRef) : null;
  if (targetRef && !requestedRef) {
    return { ok: false, message: 'รหัส Commit หรือ Branch/Tag ไม่ถูกต้อง' };
  }

  const jobId = options?.parentJobId || `gh-stage-${Date.now().toString(36)}`;
  const ownsProgress = !options?.parentJobId;
  const makeDiffSteps = (
    s1: UpdateProgressStep['status'],
    s2: UpdateProgressStep['status'],
    s3: UpdateProgressStep['status'],
    d1?: string,
    d2?: string,
    d3?: string
  ): UpdateProgressStep[] => [
    { id: 'download', title: '1. เชื่อมต่อ GitHub & ดาวน์โหลด', subtitle: 'ดึงซอร์สโค้ดจากรีโมทและแตกไฟล์', status: s1, detail: d1 || null },
    { id: 'scan', title: '2. สแกนและเทียบ SHA-256', subtitle: 'เปรียบเทียบไฟล์กับเครื่องปัจจุบัน', status: s2, detail: d2 || null },
    { id: 'summary', title: '3. สรุปผลและจัดหมวดไฟล์', subtitle: 'แยกไฟล์เพิ่ม / แก้ไข / Protected', status: s3, detail: d3 || null },
  ];
  if (ownsProgress) setProgressOwner(jobId);
  if (ownsProgress) {
    updateProgress(
      {
        active: true,
        jobId,
        mode: 'github',
        operation: 'github-diff',
        stage: 'downloading',
        percent: 15,
        downloadProgress: 20,
        title: 'ดู Diff การเปลี่ยนแปลงล่าสุด',
        subtitle: 'กำลังดาวน์โหลดและวิเคราะห์ไฟล์จาก GitHub...',
        repoName: cfg.repo,
        commitSha: requestedRef || cfg.lastRemoteCommitSha || null,
        resultHeadline: null,
        resultDetail: null,
        message: `กำลังดาวน์โหลดและวิเคราะห์ความต่างจาก ${cfg.repo}${requestedRef ? ` (${requestedRef.slice(0, 7)})` : ''}...`,
        steps: makeDiffSteps('running', 'pending', 'pending', `กำลังดาวน์โหลด tarball จาก ${cfg.repo}`),
        startedAt: new Date().toISOString(),
        finishedAt: null,
        error: null,
      },
      jobId
    );
  } else {
    updateProgress(
      {
        percent: 15,
        downloadProgress: 20,
        message: `กำลังดาวน์โหลดไฟล์จาก ${cfg.repo}${requestedRef ? ` (${requestedRef.slice(0, 7)})` : ''}...`,
      },
      jobId
    );
  }

  try {
    const { token } = getEffectiveGithubToken();
    const ref = requestedRef || (cfg.sourceMode === 'release' && cfg.lastRemoteReleaseTag ? cfg.lastRemoteReleaseTag : cfg.branch || 'main');

    // Fetch exact commit metadata when inspecting a specific commit/ref
    let commitSha = cfg.lastRemoteCommitSha || ref;
    let commitMessage = cfg.lastRemoteCommitMessage || '';
    let commitAuthor = cfg.lastRemoteAuthor || '';
    let commitDate = cfg.lastRemoteCommitDate || '';
    if (requestedRef && requestedRef !== cfg.lastRemoteCommitSha) {
      try {
        const metaRes = await safeGithubFetch(
          `${GITHUB_API_BASE}/repos/${cfg.owner}/${cfg.name}/commits/${encodeURIComponent(requestedRef)}`,
          token
        );
        if (metaRes.ok) {
          const metaJson = (await metaRes.json()) as any;
          commitSha = metaJson.sha || requestedRef;
          commitMessage = String(metaJson.commit?.message || '').split('\n')[0];
          commitAuthor = metaJson.commit?.author?.name || metaJson.author?.login || '';
          commitDate = metaJson.commit?.author?.date || '';
        } else {
          commitSha = requestedRef;
          commitMessage = '';
          commitAuthor = '';
          commitDate = '';
        }
      } catch {
        commitSha = requestedRef;
      }
    }

    const tarUrl = `${GITHUB_API_BASE}/repos/${cfg.owner}/${cfg.name}/tarball/${encodeURIComponent(ref)}`;
    const res = await safeGithubFetch(tarUrl, token, 'application/vnd.github+json', 4, 90_000);
    if (!res.ok) {
      throw new Error(await describeGithubHttpError(res, 'ดาวน์โหลดซอร์สโค้ดจาก GitHub ไม่สำเร็จ'));
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > MAX_TARBALL_BYTES) {
      throw new Error(`ขนาดไฟล์จาก GitHub เกินขีดจำกัด ${Math.round(MAX_TARBALL_BYTES / 1024 / 1024)} MB`);
    }
    const buf = Buffer.from(arrayBuf);

    const stagingId = `gh-${crypto.randomBytes(6).toString('hex')}`;
    const stageDir = resolveConfinedPath(GITHUB_STAGING_DIR, stagingId);
    const extractDir = path.join(stageDir, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });
    const archiveFile = path.join(stageDir, 'repo.tar.gz');
    fs.writeFileSync(archiveFile, buf);

    const archiveSizeMb = (buf.length / (1024 * 1024)).toFixed(2);
    if (ownsProgress) {
      updateProgress(
        {
          percent: 50,
          downloadProgress: 100,
          verificationProgress: 25,
          stage: 'verifying',
          commitSha: commitSha || null,
          message: 'กำลังแตกไฟล์และตรวจสอบ SHA-256...',
          steps: makeDiffSteps(
            'completed',
            'running',
            'pending',
            `ดาวน์โหลด ${ref.slice(0, 12)} สำเร็จ (${archiveSizeMb} MB)`,
            'กำลังแตกไฟล์และคำนวณ SHA-256 เทียบกับไฟล์บนเครื่อง'
          ),
        },
        jobId
      );
    } else {
      updateProgress({ percent: 25, downloadProgress: 100, verificationProgress: 25, message: 'กำลังแตกไฟล์และตรวจสอบ SHA-256...' }, jobId);
    }

    await tar.extract({
      file: archiveFile,
      cwd: extractDir,
      strip: 1,
      filter: (entryPath, entry) => {
        if ((entry as any).type === 'SymbolicLink' || (entry as any).type === 'Link') return false;
        const normalized = normalizeUnixRelPath(entryPath);
        return Boolean(normalized);
      },
    });

    const scanRoot = cfg.subPath ? resolveConfinedPath(extractDir, cfg.subPath) : extractDir;
    const items: GitHubDiffPreviewItem[] = [];
    const blockedItems: Array<{ path: string; reason: string }> = [];
    let totalScannedFiles = 0;
    let unchangedCount = 0;
    let staticNoBuild = 0;
    let frontendBuild = 0;
    let plugin = 0;
    let core = 0;
    let configCount = 0;

    const walk = (dir: string, relBase: string) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.isSymbolicLink()) continue;
        const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (['.git', '.github', 'node_modules', 'uploads', 'smart-updates', 'tmp', 'backups'].includes(ent.name)) continue;
          walk(full, rel);
        } else if (ent.isFile()) {
          totalScannedFiles++;
          const normalized = normalizeUnixRelPath(rel);
          if (!normalized) continue;
          const category: UpdateFileCategory = classifyFileCategory(normalized);
          if (isProtectedPath(normalized) || isDisallowedExecutableForStatic(normalized, category)) {
            blockedItems.push({
              path: normalized,
              reason: isProtectedPath(normalized) ? 'Protected system/data path' : 'Disallowed executable',
            });
            continue;
          }
          const remoteBuf = fs.readFileSync(full);
          const remoteSha = computeBufferSha256(remoteBuf);
          const localAbs = resolveConfinedPath(APP_ROOT, normalized);
          const localSha = computeFileSha256(localAbs);
          const localSize = fs.existsSync(localAbs) ? fs.statSync(localAbs).size : null;

          if (localSha && localSha === remoteSha) {
            unchangedCount++;
            continue;
          }

          if (category === 'A_STATIC_NO_BUILD') staticNoBuild++;
          else if (category === 'B_PARTIAL_BUILD') frontendBuild++;
          else if (category === 'C_RUNTIME_PLUGIN') plugin++;
          else if (category === 'D_CORE_WORKER') core++;
          else if (category === 'E_CONFIG_RELOAD') configCount++;

          items.push({
            path: normalized,
            category,
            size: remoteBuf.length,
            sha256: remoteSha,
            localSize,
            localSha256: localSha,
            action: localSha ? 'modify' : 'add',
          });
        }
      }
    };
    walk(scanRoot, '');

    const preview: GitHubStagedPreview = {
      stagingId,
      createdAt: formatBangkokDateTime(),
      repo: cfg.repo,
      ref,
      commitSha,
      commitMessage,
      commitAuthor,
      commitDate,
      releaseTag: requestedRef ? null : cfg.lastRemoteReleaseTag,
      totalScannedFiles,
      unchangedCount,
      items: items.sort((a, b) => a.path.localeCompare(b.path)),
      blockedItems,
      counts: {
        total: items.length,
        staticNoBuild,
        frontendBuild,
        plugin,
        core,
        config: configCount,
        blocked: blockedItems.length,
      },
    };

    fs.writeFileSync(path.join(stageDir, 'preview.json'), JSON.stringify(preview, null, 2), 'utf8');
    fs.writeFileSync(getLatestPreviewMetaFile(), JSON.stringify(preview, null, 2), 'utf8');
    pruneOldGithubStagingDirs(3, stagingId);

    if (ownsProgress) {
      const shortSha = commitSha.slice(0, 7);
      const diffHeadline =
        items.length > 0
          ? `พบความแตกต่าง ${items.length} ไฟล์ (${shortSha}${commitMessage ? `: ${commitMessage}` : ''})`
          : `ไม่พบความแตกต่าง (${shortSha}${commitMessage ? `: ${commitMessage}` : ''})`;
      const diffDetail =
        items.length > 0
          ? `เปลี่ยนแปลง ${items.length} ไฟล์ · ตรงกันแล้ว ${unchangedCount} ไฟล์ · บล็อก (Protected) ${blockedItems.length} ไฟล์`
          : `ไฟล์บนเครื่องตรงกับ GitHub ทั้งหมด ${unchangedCount} ไฟล์ · บล็อก (Protected) ${blockedItems.length} ไฟล์`;
      updateProgress(
        {
          active: false,
          stage: 'completed',
          percent: 100,
          downloadProgress: 100,
          verificationProgress: 100,
          healthCheckStatus: 'passed',
          subtitle: 'เปรียบเทียบไฟล์จาก GitHub กับเครื่องเรียบร้อยแล้ว',
          resultHeadline: diffHeadline,
          resultDetail: diffDetail,
          commitSha,
          message: `วิเคราะห์ความต่างสำเร็จ: พบไฟล์เปลี่ยนแปลง ${items.length} ไฟล์`,
          steps: makeDiffSteps(
            'completed',
            'completed',
            'completed',
            `ดาวน์โหลด ${ref.slice(0, 12)} สำเร็จ (${(buf.length / (1024 * 1024)).toFixed(2)} MB)`,
            `สแกนทั้งหมด ${totalScannedFiles} ไฟล์ · ตรงกันแล้ว ${unchangedCount} ไฟล์`,
            `เพิ่ม/แก้ไข ${items.length} ไฟล์ (A:${staticNoBuild} B:${frontendBuild} C:${plugin} D:${core} E:${configCount}) · บล็อก ${blockedItems.length} ไฟล์`
          ),
          finishedAt: new Date().toISOString(),
          error: null,
        },
        jobId
      );
      setProgressOwner(null);
    }

    appendUpdateLog({
      category: 'update',
      level: 'info',
      action: 'GITHUB_STAGED',
      actor,
      detail: `วิเคราะห์ความต่าง ${cfg.repo}@${commitSha.slice(0, 7)}: เปลี่ยนแปลง ${items.length} ไฟล์, เหมือนเดิม ${unchangedCount} ไฟล์, บล็อก ${blockedItems.length} ไฟล์`,
    });

    return { ok: true, preview, message: `วิเคราะห์ ${commitSha.slice(0, 7)} สำเร็จ: พบไฟล์แตกต่าง ${items.length} ไฟล์` };
  } catch (err: any) {
    if (ownsProgress) {
      const msg = err?.message || 'วิเคราะห์ความต่างจาก GitHub ไม่สำเร็จ';
      updateProgress(
        {
          active: false,
          stage: 'failed',
          percent: 100,
          subtitle: 'ไม่สามารถเปรียบเทียบไฟล์ได้',
          resultHeadline: 'วิเคราะห์ความต่าง (Diff) ไม่สำเร็จ',
          resultDetail: msg,
          error: msg,
          message: msg,
          steps: makeDiffSteps('failed', 'pending', 'pending', msg),
          finishedAt: new Date().toISOString(),
        },
        jobId
      );
      setProgressOwner(null);
    }
    return { ok: false, message: err?.message || 'วิเคราะห์ความต่างจาก GitHub ไม่สำเร็จ' };
  }
}

export function getGithubStagedFileDiff(stagingId: string, relPath: string): FileDiffResult {
  const safeId = String(stagingId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const normalized = normalizeUnixRelPath(relPath);
  if (!safeId || !normalized || isProtectedPath(normalized)) {
    throw new Error('พารามิเตอร์ไม่ถูกต้องหรือไฟล์ถูกป้องกัน');
  }
  const cfg = loadGithubRepoConfig();
  const stageDir = resolveConfinedPath(GITHUB_STAGING_DIR, safeId);
  const extractDir = path.join(stageDir, 'extracted');
  const scanRoot = cfg.subPath ? resolveConfinedPath(extractDir, cfg.subPath) : extractDir;
  const remoteAbs = resolveConfinedPath(scanRoot, normalized);
  const localAbs = resolveConfinedPath(APP_ROOT, normalized);
  const oldBuf = readFileBufferSafe(localAbs);
  const newBuf = readFileBufferSafe(remoteAbs);
  return buildFileDiffFromBuffers(normalized, oldBuf, newBuf);
}

export async function syncAndDeployFromGithub(options: {
  stagingId?: string;
  targetRef?: string;
  includeCore?: boolean;
  includeFrontendBuild?: boolean;
  autoBuild?: boolean;
  autoReload?: boolean;
  selectedPaths?: string[];
  actor: string;
}): Promise<{
  ok: boolean;
  appliedCount: number;
  skippedCoreCount: number;
  skippedBuildCount: number;
  dependenciesChanged: boolean;
  buildExecuted: boolean;
  buildOk?: boolean;
  buildDurationMs?: number;
  buildSummary?: string;
  rolledBack?: boolean;
  hotReloaded?: boolean;
  hotReloadMessage?: string;
  hasSmartUpdateChanges?: boolean;
  hasServerCoreChanges?: boolean;
  reloadTriggered?: boolean;
  backupId?: string;
  requiresBuild: boolean;
  requiresRestart: boolean;
  commitSha?: string;
  preview?: GitHubStagedPreview;
  message: string;
}> {
  const lock = acquireUpdateLock('github-sync', options.actor);
  if (!lock.ok) {
    return {
      ok: false,
      appliedCount: 0,
      skippedCoreCount: 0,
      skippedBuildCount: 0,
      dependenciesChanged: false,
      buildExecuted: false,
      requiresBuild: false,
      requiresRestart: false,
      message: lock.message || 'ระบบถูก lock อยู่',
    };
  }

  const requestedRef = options.targetRef ? sanitizeGitRef(options.targetRef) : null;
  if (options.targetRef && !requestedRef) {
    releaseUpdateLock(lock.lockId);
    return {
      ok: false,
      appliedCount: 0,
      skippedCoreCount: 0,
      skippedBuildCount: 0,
      dependenciesChanged: false,
      buildExecuted: false,
      requiresBuild: false,
      requiresRestart: false,
      message: 'รหัส Commit หรือ Branch/Tag ไม่ถูกต้อง',
    };
  }

  const jobId = `gh-sync-${Date.now().toString(36)}`;
  const initialCfg = loadGithubRepoConfig();
  const makeSyncSteps = (
    s1: UpdateProgressStep['status'],
    s2: UpdateProgressStep['status'],
    s3: UpdateProgressStep['status'],
    d1?: string,
    d2?: string,
    d3?: string
  ): UpdateProgressStep[] => [
    { id: 'backup', title: '1. สำรองข้อมูลและตรวจสอบ', subtitle: 'ดาวน์โหลดและสร้าง Backup ก่อนอัปเดต', status: s1, detail: d1 || null },
    { id: 'apply', title: '2. ซิงค์ไฟล์ที่เลือก', subtitle: 'คัดลอกไฟล์และข้าม Protected', status: s2, detail: d2 || null },
    { id: 'finalize', title: '3. Build ตรวจสอบและบันทึกประวัติ', subtitle: 'Build ระบบ อัปเดต SHA และบันทึก Log', status: s3, detail: d3 || null },
  ];

  setProgressOwner(jobId);
  updateProgress(
    {
      active: true,
      jobId,
      mode: 'github',
      operation: 'github-sync',
      stage: 'locking',
      percent: 10,
      title: 'ซิงค์และอัปเดตจาก GitHub',
      subtitle: 'กำลังเตรียมข้อมูลและตรวจสอบไฟล์...',
      repoName: initialCfg.repo || null,
      commitSha: requestedRef || initialCfg.lastRemoteCommitSha || null,
      resultHeadline: null,
      resultDetail: null,
      message: 'กำลังเตรียมการซิงค์และอัปเดต...',
      steps: makeSyncSteps('running', 'pending', 'pending', `เตรียมตรวจสอบข้อมูลจาก ${initialCfg.repo || 'GitHub'}`),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    },
    jobId
  );

  let createdBackupId: string | undefined;

  try {
    let preview = getLatestGithubStagedPreview();
    const needsStage =
      !preview ||
      Boolean(initialCfg.repo && preview.repo !== initialCfg.repo) ||
      (options.stagingId && preview.stagingId !== options.stagingId) ||
      (requestedRef && preview.commitSha !== requestedRef && preview.ref !== requestedRef);

    if (needsStage) {
      const staged = await stageGithubRepositoryPreview(options.actor, requestedRef || undefined, { parentJobId: jobId });
      if (!staged.ok || !staged.preview) {
        updateProgress(
          {
            active: false,
            stage: 'failed',
            percent: 100,
            subtitle: 'ไม่สามารถเตรียมไฟล์สำหรับซิงค์ได้',
            resultHeadline: 'ซิงค์และอัปเดตไม่สำเร็จ',
            resultDetail: staged.message,
            message: staged.message,
            error: staged.message,
            steps: makeSyncSteps('failed', 'pending', 'pending', staged.message),
            finishedAt: new Date().toISOString(),
          },
          jobId
        );
        return {
          ok: false,
          appliedCount: 0,
          skippedCoreCount: 0,
          skippedBuildCount: 0,
          dependenciesChanged: false,
          buildExecuted: false,
          requiresBuild: false,
          requiresRestart: false,
          message: staged.message,
        };
      }
      preview = staged.preview;
    }

    const cfg = loadGithubRepoConfig();
    const allowCore = Boolean(options.includeCore ?? cfg.includeCore);
    const allowBuild = options.includeFrontendBuild !== false;
    const isProduction = process.env.NODE_ENV === 'production';
    const shouldAutoBuild = typeof options.autoBuild === 'boolean' ? options.autoBuild : isProduction;
    const shouldAutoReload = typeof options.autoReload === 'boolean' ? options.autoReload : isProduction;
    const selectedSet = Array.isArray(options.selectedPaths)
      ? new Set(options.selectedPaths.map(normalizeUnixRelPath))
      : null;

    if (selectedSet && selectedSet.size === 0) {
      const msg = 'กรุณาเลือกไฟล์ที่ต้องการซิงค์อย่างน้อย 1 ไฟล์';
      updateProgress(
        {
          active: false,
          stage: 'failed',
          percent: 100,
          subtitle: 'ยังไม่ได้เลือกไฟล์',
          resultHeadline: 'ยกเลิกการซิงค์',
          resultDetail: msg,
          message: msg,
          error: msg,
          steps: makeSyncSteps('failed', 'pending', 'pending', msg),
          finishedAt: new Date().toISOString(),
        },
        jobId
      );
      return {
        ok: false,
        appliedCount: 0,
        skippedCoreCount: 0,
        skippedBuildCount: 0,
        dependenciesChanged: false,
        buildExecuted: false,
        requiresBuild: false,
        requiresRestart: false,
        message: msg,
      };
    }

    let skippedCoreCount = 0;
    let skippedBuildCount = 0;
    const toApply = preview.items.filter((item) => {
      if (selectedSet && !selectedSet.has(item.path)) return false;
      if (item.category === 'F_PROTECTED') return false;
      if (item.category === 'D_CORE_WORKER' && !allowCore) {
        skippedCoreCount++;
        return false;
      }
      if (item.category === 'B_PARTIAL_BUILD' && !allowBuild) {
        skippedBuildCount++;
        return false;
      }
      return true;
    });

    if (toApply.length === 0) {
      const shortSha = preview.commitSha.slice(0, 7);
      const isTrulyIdentical = preview.items.length === 0;
      const isPartialSkip = skippedCoreCount > 0 || skippedBuildCount > 0;
      if (isTrulyIdentical) {
        await saveGithubRepoConfigAsync({
          lastSyncedCommitSha: preview.commitSha,
          lastSyncedReleaseTag: preview.releaseTag,
          lastSyncedAt: formatBangkokDateTime(),
          lastError: null,
        });
        emitGithubStatusChange('synced');
      }
      const msg = isTrulyIdentical
        ? `ไฟล์บนเครื่องตรงกับ Commit ${shortSha} ทั้งหมดแล้ว (${preview.unchangedCount} ไฟล์)`
        : isPartialSkip
        ? `ยังไม่ได้อัปเดตไฟล์ (${skippedCoreCount > 0 ? `ข้าม Backend Core ${skippedCoreCount} ไฟล์` : ''}${skippedCoreCount > 0 && skippedBuildCount > 0 ? ', ' : ''}${skippedBuildCount > 0 ? `ข้าม Frontend ${skippedBuildCount} ไฟล์` : ''}) — เปิดตัวเลือก "อนุญาตให้รวมไฟล์หมวด D (Backend Core)" แล้วลองซิงค์อีกครั้ง`
        : 'ไม่มีไฟล์ที่ตรงเงื่อนไขสำหรับซิงค์ (บางไฟล์อาจอยู่ในหมวด Core หรือ Protected)';
      updateProgress(
        {
          active: false,
          stage: 'completed',
          percent: 100,
          deploymentProgress: 100,
          healthCheckStatus: isPartialSkip ? 'pending' : 'passed',
          subtitle: isPartialSkip ? 'ข้ามไฟล์ที่ไม่ได้รับอนุญาต' : 'ตรวจสอบเรียบร้อย ไม่มีไฟล์ที่ต้องเขียนทับ',
          resultHeadline: isTrulyIdentical
            ? `ตรงกับเวอร์ชันที่เลือก (${shortSha})`
            : `ยังไม่ได้ซิงค์ไฟล์ (${shortSha})`,
          resultDetail: msg,
          commitSha: preview.commitSha,
          message: msg,
          steps: makeSyncSteps(
            'completed',
            isPartialSkip ? 'pending' : 'completed',
            isTrulyIdentical ? 'completed' : 'pending',
            `ตรวจสอบไฟล์ทั้งหมด ${preview.totalScannedFiles} ไฟล์แล้ว`,
            isPartialSkip ? `ข้าม Core ${skippedCoreCount} / Frontend ${skippedBuildCount} ไฟล์` : 'ไม่พบไฟล์ที่ต้องคัดลอกเพิ่มเติม',
            isTrulyIdentical ? `อัปเดตสถานะ Commit ล่าสุดเป็น ${shortSha}` : 'คง SHA เดิมไว้จนกว่าจะอัปเดตไฟล์ครบ'
          ),
          finishedAt: new Date().toISOString(),
          error: null,
        },
        jobId
      );
      return {
        ok: true,
        appliedCount: 0,
        skippedCoreCount,
        skippedBuildCount,
        dependenciesChanged: false,
        buildExecuted: false,
        requiresBuild: false,
        requiresRestart: false,
        commitSha: isTrulyIdentical ? preview.commitSha : cfg.lastSyncedCommitSha || undefined,
        preview,
        message: msg,
      };
    }

    updateProgress(
      {
        active: true,
        stage: 'backup',
        percent: 25,
        commitSha: preview.commitSha,
        message: `กำลังสำรองข้อมูล ${toApply.length} ไฟล์ก่อนอัปเดต...`,
        steps: makeSyncSteps('running', 'pending', 'pending', `กำลังสร้าง Snapshot Backup ก่อนเขียนทับ ${toApply.length} ไฟล์`),
      },
      jobId
    );

    const backup = await createPreUpdateSnapshotBackup(
      'github-sync',
      toApply.filter((i) => i.action === 'modify').map((i) => i.path),
      `ก่อนซิงค์จาก ${preview.repo} (${preview.commitSha.slice(0, 7)})`
    );
    createdBackupId = backup.backupId;

    const step1Detail = `สร้าง Backup สำเร็จ (${backup.backupId}) · เตรียมซิงค์ ${toApply.length} ไฟล์`;
    const stageDir = resolveConfinedPath(GITHUB_STAGING_DIR, preview.stagingId);
    const extractDir = path.join(stageDir, 'extracted');
    const scanRoot = cfg.subPath ? resolveConfinedPath(extractDir, cfg.subPath) : extractDir;

    let appliedCount = 0;
    let requiresBuild = false;
    let hasSmartUpdateChanges = false;
    let hasServerCoreChanges = false;
    let dependenciesChanged = false;

    updateProgress(
      {
        stage: 'deploying',
        percent: 35,
        message: `กำลังคัดลอกไฟล์ที่เลือก (0/${toApply.length})...`,
        steps: makeSyncSteps('completed', 'running', 'pending', step1Detail, `กำลังคัดลอก ${toApply.length} ไฟล์เข้าสู่ระบบ`),
      },
      jobId
    );

    for (let idx = 0; idx < toApply.length; idx++) {
      const item = toApply[idx];
      const src = resolveConfinedPath(scanRoot, item.path);
      if (!fs.existsSync(src)) continue;
      const buf = fs.readFileSync(src);
      writeAtomicConfinedFile(item.path, buf);
      appliedCount++;
      if (item.path === 'package.json') dependenciesChanged = true;
      if (item.category === 'B_PARTIAL_BUILD') requiresBuild = true;
      if (isSmartUpdateEnginePath(item.path)) hasSmartUpdateChanges = true;
      if (isServerBootstrapPath(item.path)) hasServerCoreChanges = true;

      if (idx % 10 === 0 || idx === toApply.length - 1) {
        updateProgress(
          {
            stage: 'deploying',
            percent: 35 + Math.round(((idx + 1) / toApply.length) * 35),
            deploymentProgress: Math.round(((idx + 1) / toApply.length) * 100),
            message: `กำลังอัปเดตไฟล์ (${idx + 1}/${toApply.length}): ${item.path}`,
            steps: makeSyncSteps(
              'completed',
              'running',
              'pending',
              step1Detail,
              `คัดลอกแล้ว ${idx + 1}/${toApply.length} ไฟล์ (${item.path})`
            ),
          },
          jobId
        );
      }
    }

    const shortSha = preview.commitSha.slice(0, 7);
    const skipNote = skippedCoreCount > 0 ? ` · ข้าม Backend Core ${skippedCoreCount} ไฟล์` : '';
    const step2Detail = `อัปเดตไฟล์สำเร็จ ${appliedCount} ไฟล์ (ข้าม Protected ${preview.counts.blocked} ไฟล์${skipNote})`;

    // Execute real build when frontend/server bootstrap files changed and autoBuild is enabled
    let buildExecuted = false;
    let buildOk: boolean | undefined;
    let buildDurationMs: number | undefined;
    let buildSummary: string | undefined;
    let rolledBack = false;
    let hotReloaded = false;
    let hotReloadMessage: string | undefined;
    let reloadTriggered = false;

    const buildMode: 'frontend' | 'full' = hasServerCoreChanges ? 'full' : 'frontend';
    const needsBuildNow = (requiresBuild || hasServerCoreChanges) && shouldAutoBuild;
    if (needsBuildNow) {
      updateProgress(
        {
          stage: 'verifying',
          percent: 75,
          message:
            buildMode === 'frontend'
              ? 'กำลัง Build หน้าเว็บ (vite build) — ไม่ต้องรีสตาร์ท Node.js...'
              : 'กำลัง Build ระบบ (vite build & esbuild server.ts)...',
          steps: makeSyncSteps(
            'completed',
            'completed',
            'running',
            step1Detail,
            step2Detail,
            buildMode === 'frontend' ? 'กำลังรัน vite build เพื่ออัปเดต dist/ ทันที' : 'กำลังรัน npm run build เพื่อสร้าง dist/ ล่าสุด'
          ),
        },
        jobId
      );
      const buildRes = await runProjectBuild({ actor: options.actor, parentJobId: jobId, mode: buildMode });
      buildExecuted = true;
      buildOk = buildRes.ok;
      buildDurationMs = buildRes.durationMs;
      buildSummary = buildRes.outputSummary;

      if (!buildRes.ok) {
        // Automatic rollback so production is never left in a broken state
        try {
          await restorePreUpdateBackup(backup.backupId, options.actor);
          rolledBack = true;
        } catch {
          rolledBack = false;
        }
        const failMsg = `Build ไม่สำเร็จหลังซิงค์ ${appliedCount} ไฟล์${rolledBack ? ` (ย้อนคืนไฟล์จาก Backup ${backup.backupId} อัตโนมัติแล้ว)` : ''} — ${buildRes.errorDetail || buildRes.outputSummary}`;
        updateProgress(
          {
            active: false,
            stage: 'failed',
            percent: 100,
            healthCheckStatus: 'failed',
            subtitle: rolledBack ? 'ย้อนคืนไฟล์เดิมอัตโนมัติเรียบร้อยแล้ว' : 'กรุณาตรวจสอบและกู้คืน Backup',
            resultHeadline: `Build ไม่สำเร็จ (${shortSha})`,
            resultDetail: failMsg.slice(0, 420),
            error: failMsg.slice(0, 600),
            message: failMsg.slice(0, 300),
            steps: makeSyncSteps('completed', 'completed', 'failed', step1Detail, step2Detail, failMsg.slice(0, 300)),
            finishedAt: new Date().toISOString(),
          },
          jobId
        );
        return {
          ok: false,
          appliedCount,
          skippedCoreCount,
          skippedBuildCount,
          dependenciesChanged,
          buildExecuted: true,
          buildOk: false,
          buildDurationMs,
          buildSummary,
          rolledBack,
          hotReloaded: false,
          hasSmartUpdateChanges,
          hasServerCoreChanges,
          backupId: backup.backupId,
          requiresBuild,
          requiresRestart: hasServerCoreChanges,
          commitSha: cfg.lastSyncedCommitSha || undefined,
          preview,
          message: failMsg,
        };
      }
    }

    // Live zero-restart Hot-Reload for Smart Update Engine routes (src/smartUpdate/*)
    let reloadNote = '';
    if (hasSmartUpdateChanges && registeredSmartUpdateCtx?.hotReloadRouter && (!buildExecuted || buildOk)) {
      try {
        const hr = await registeredSmartUpdateCtx.hotReloadRouter();
        hotReloaded = hr.ok;
        hotReloadMessage = hr.message;
        reloadNote = hr.ok
          ? ' · Hot-Reload Smart Update สำเร็จทันที (ไม่ต้องรีสตาร์ท Node.js)'
          : ` · Hot-Reload ไม่สำเร็จ (${hr.message})`;
      } catch (err: any) {
        hotReloaded = false;
        hotReloadMessage = err?.message || 'Hot-Reload ไม่สำเร็จ';
        reloadNote = ` · Hot-Reload ไม่สำเร็จ (${hotReloadMessage})`;
      }
    }

    // Only root server bootstrap changes (server.ts, package.json, etc.) require process reload.
    // Static, Config, Frontend (vite build), Migrations, and Smart Update Engine apply with ZERO restart.
    const needsProcessRestart = hasServerCoreChanges || (hasSmartUpdateChanges && !hotReloaded);
    if (needsProcessRestart && shouldAutoReload && isProduction && (!buildExecuted || buildOk)) {
      const rel = triggerPassengerReload(options.actor);
      reloadTriggered = rel.ok;
      reloadNote += rel.ok
        ? ' · สั่งรีโหลดเบื้องหลังอัตโนมัติ (tmp/restart.txt) แล้ว'
        : ` · ${rel.message}`;
    }

    // Only advance synced SHA when no eligible files were skipped due to unchecked Core/Build toggles
    const isCompleteSync = skippedCoreCount === 0 && skippedBuildCount === 0;
    if (isCompleteSync) {
      await saveGithubRepoConfigAsync({
        lastSyncedCommitSha: preview.commitSha,
        lastSyncedReleaseTag: preview.releaseTag,
        lastSyncedAt: formatBangkokDateTime(),
        lastError: null,
      });
      emitGithubStatusChange('synced');
    }

    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: isCompleteSync ? 'GITHUB_SYNCED' : 'GITHUB_SYNCED_PARTIAL',
      actor: options.actor,
      releaseId: shortSha,
      detail: `ซิงค์ ${preview.repo}@${preview.ref} สำเร็จ ${appliedCount} ไฟล์ (Backup: ${backup.backupId}${buildExecuted ? `, Build(${buildMode}): ${buildOk ? 'OK' : 'FAIL'}` : ''}${hotReloaded ? ', HotReloaded' : ''}${reloadTriggered ? ', AutoReloaded' : ''}${skipNote})`,
    });

    const parts: string[] = [];
    if (isCompleteSync) {
      parts.push(`อัปเดตจาก Commit ${shortSha} สำเร็จ ${appliedCount} ไฟล์`);
    } else {
      parts.push(`อัปเดตบางส่วนจาก Commit ${shortSha} สำเร็จ ${appliedCount} ไฟล์ (ข้าม Core ${skippedCoreCount} ไฟล์ — ยังไม่เลื่อน SHA ล่าสุด)`);
    }
    if (buildExecuted && buildOk && buildSummary) parts.push(buildSummary);
    else if (requiresBuild && !buildExecuted) parts.push('แนะนำให้กดปุ่ม "Build ระบบ" เพื่อให้ไฟล์ Frontend มีผล');
    if (hotReloaded) parts.push('Hot-Reload Smart Update ทันที');
    if (dependenciesChanged) parts.push('package.json เปลี่ยนแปลง — แนะนำให้รัน npm install บนเซิร์ฟเวอร์');
    if (reloadTriggered) {
      parts.push('โหลดการเปลี่ยนแปลง server.ts เบื้องหลังอัตโนมัติแล้ว');
    } else if (needsProcessRestart) {
      parts.push('มีการแก้ไขไฟล์หลักของเซิร์ฟเวอร์ (server.ts/package.json) แนะนำให้รีโหลด Node.js');
    } else {
      parts.push('ไม่ต้องรีสตาร์ท Node.js Server');
    }

    const summaryMsg = parts.join(' · ');

    updateProgress(
      {
        active: false,
        stage: 'completed',
        percent: 100,
        deploymentProgress: 100,
        healthCheckStatus: 'passed',
        subtitle: needsProcessRestart && !reloadTriggered
          ? 'ซิงค์ไฟล์เรียบร้อย (มีการแก้ไขไฟล์หลักเซิร์ฟเวอร์)'
          : 'ใช้งานได้ทันทีโดยไม่ต้องรีสตาร์ท Node.js Server',
        resultHeadline: `${isCompleteSync ? 'ซิงค์และอัปเดตสำเร็จ' : 'ซิงค์บางส่วนสำเร็จ'} (${shortSha}${preview.commitMessage ? `: ${preview.commitMessage}` : ''})`,
        resultDetail: summaryMsg,
        commitSha: preview.commitSha,
        message: summaryMsg,
        steps: makeSyncSteps(
          'completed',
          'completed',
          'completed',
          step1Detail,
          step2Detail,
          `${buildExecuted && buildSummary ? buildSummary : `บันทึกสถานะ Commit ${shortSha} เรียบร้อยแล้ว`}${reloadNote}`
        ),
        finishedAt: new Date().toISOString(),
        error: null,
      },
      jobId
    );

    return {
      ok: true,
      appliedCount,
      skippedCoreCount,
      skippedBuildCount,
      dependenciesChanged,
      buildExecuted,
      buildOk,
      buildDurationMs,
      buildSummary,
      rolledBack,
      hotReloaded,
      hotReloadMessage,
      hasSmartUpdateChanges,
      hasServerCoreChanges,
      reloadTriggered,
      backupId: backup.backupId,
      requiresBuild: requiresBuild && !(buildExecuted && buildOk),
      requiresRestart: needsProcessRestart && !reloadTriggered,
      commitSha: isCompleteSync ? preview.commitSha : cfg.lastSyncedCommitSha || undefined,
      preview,
      message: summaryMsg,
    };
  } catch (err: any) {
    const msg = err?.message || 'ซิงค์ไม่สำเร็จ';
    updateProgress(
      {
        active: false,
        stage: 'failed',
        percent: 100,
        subtitle: 'เกิดข้อผิดพลาดระหว่างซิงค์ไฟล์',
        resultHeadline: 'ซิงค์และอัปเดตไม่สำเร็จ',
        resultDetail: createdBackupId ? `${msg} (Backup: ${createdBackupId})` : msg,
        error: msg,
        message: msg,
        steps: makeSyncSteps('completed', 'failed', 'pending', createdBackupId ? `Backup: ${createdBackupId}` : undefined, msg),
        finishedAt: new Date().toISOString(),
      },
      jobId
    );
    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'GITHUB_SYNC_FAILED',
      actor: options.actor,
      detail: err?.message || 'unknown error',
    });
    return {
      ok: false,
      appliedCount: 0,
      skippedCoreCount: 0,
      skippedBuildCount: 0,
      dependenciesChanged: false,
      buildExecuted: false,
      backupId: createdBackupId,
      requiresBuild: false,
      requiresRestart: false,
      message: msg,
    };
  } finally {
    setProgressOwner(null);
    releaseUpdateLock(lock.lockId);
  }
}

export function disconnectGithubRepo(clearToken = true, actor = 'admin'): GitHubPublicStatus {
  if (clearToken) clearSavedGithubToken();
  try {
    const metaFile = getLatestPreviewMetaFile();
    if (fs.existsSync(metaFile)) fs.unlinkSync(metaFile);
  } catch {
    // ignore cleanup errors
  }
  saveGithubRepoConfig({
    enabled: false,
    repo: '',
    owner: '',
    name: '',
    branch: 'main',
    releaseTag: '',
    subPath: '',
    lastRemoteCommitSha: null,
    lastRemoteCommitMessage: null,
    lastRemoteAuthor: null,
    lastRemoteCommitDate: null,
    lastRemoteReleaseTag: null,
    lastSyncedCommitSha: null,
    lastSyncedReleaseTag: null,
    lastSyncedAt: null,
    lastRepoVisibility: 'unknown',
    lastError: null,
  });
  appendUpdateLog({
    category: 'update',
    level: 'warn',
    action: 'GITHUB_DISCONNECTED',
    actor,
    detail: `ยกเลิกการเชื่อมต่อ GitHub Repository${clearToken ? ' และลบ Token ที่เข้ารหัสไว้' : ''}`,
  });
  return emitGithubStatusChange('disconnected');
}
