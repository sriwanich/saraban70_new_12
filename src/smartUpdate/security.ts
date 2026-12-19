import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import type { UpdateFileCategory } from './types';

export const APP_ROOT = path.resolve(process.cwd());
export const SMART_UPDATES_ROOT = path.join(APP_ROOT, 'smart-updates');
export const KEYS_DIR = path.join(SMART_UPDATES_ROOT, 'keys');
const SIGNING_KEY_FILE = path.join(KEYS_DIR, 'manifest-signing.key');

let cachedSigningSecret: string | null = null;

export function formatBangkokDateTime(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 19);
  }
}

export function normalizeUnixRelPath(rawPath: string): string {
  const cleaned = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/\0/g, '')
    .trim();
  if (!cleaned) return '';
  const stripped = cleaned.replace(/^\/+/, '');
  const normalized = path.posix.normalize(stripped);
  if (
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.includes('/../')
  ) {
    return '';
  }
  return normalized;
}

const PROTECTED_PREFIXES = [
  '.git/',
  '.github/',
  'node_modules/',
  'uploads/',
  'smart-updates/keys/',
  'smart-updates/backups/',
  'smart-updates/staging/',
  'data/backups/',
  'backups/',
  'tmp/',
];

const PROTECTED_EXACT = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.env.staging',
  '.htaccess',
  'public/.htaccess',
  'db_store.json',
  'uploads/db_store.json',
  'uploads/db_store.json.bak',
  'uploads/dedup_index.json',
  'package-lock.json',
  'bun.lock',
  'yarn.lock',
  'pnpm-lock.yaml',
  'disaster_office69.sql',
]);

export function isProtectedPath(rawRelPath: string): boolean {
  const rel = normalizeUnixRelPath(rawRelPath).toLowerCase();
  if (!rel) return true;
  if (PROTECTED_EXACT.has(rel)) return true;
  const base = path.posix.basename(rel);
  if (base.startsWith('.env') && base !== '.env.example') return true;
  if (base.endsWith('.pem') || base.endsWith('.key') || base.endsWith('.enc.json')) return true;
  if (base === 'db_store.json' || base === 'dedup_index.json') return true;
  return PROTECTED_PREFIXES.some((prefix) => rel.startsWith(prefix));
}

export function classifyFileCategory(rawRelPath: string): UpdateFileCategory {
  const rel = normalizeUnixRelPath(rawRelPath).toLowerCase();
  if (!rel || isProtectedPath(rel)) {
    return 'F_PROTECTED';
  }
  if (rel.startsWith('smart-updates/config/')) {
    return 'E_CONFIG_RELOAD';
  }
  if (rel.startsWith('plugins/') || rel.endsWith('.mjs')) {
    return 'C_RUNTIME_PLUGIN';
  }
  if (
    rel === 'server.ts' ||
    rel === 'server.js' ||
    rel === 'app.js' ||
    rel === 'index.js' ||
    rel === 'package.json' ||
    rel === 'ecosystem.config.cjs' ||
    rel === 'deploy/ecosystem.config.cjs' ||
    rel.startsWith('src/smartupdate/') ||
    rel.startsWith('migrations/') ||
    rel.startsWith('scripts/')
  ) {
    return 'D_CORE_WORKER';
  }
  if (
    rel.startsWith('src/') ||
    rel === 'index.html' ||
    rel === 'vite.config.ts' ||
    rel === 'tsconfig.json' ||
    rel === 'postcss.config.js' ||
    rel.startsWith('tailwind.config')
  ) {
    return 'B_PARTIAL_BUILD';
  }
  if (
    rel.startsWith('public/') ||
    rel.startsWith('dist/assets/') ||
    rel.startsWith('docs/') ||
    rel.endsWith('.md') ||
    rel === 'new_changelog.json'
  ) {
    return 'A_STATIC_NO_BUILD';
  }
  return 'B_PARTIAL_BUILD';
}

export function categoryToTarget(
  cat: UpdateFileCategory,
  relPath: string
): 'frontend' | 'static' | 'plugin' | 'core' | 'config' | 'migration' {
  if (relPath.toLowerCase().startsWith('migrations/')) return 'migration';
  switch (cat) {
    case 'A_STATIC_NO_BUILD':
      return 'static';
    case 'B_PARTIAL_BUILD':
      return 'frontend';
    case 'C_RUNTIME_PLUGIN':
      return 'plugin';
    case 'E_CONFIG_RELOAD':
      return 'config';
    default:
      return 'core';
  }
}

export function resolveConfinedPath(baseDir: string, unsafeRelPath: string): string {
  const rel = normalizeUnixRelPath(unsafeRelPath);
  if (!rel) {
    throw new Error('Invalid or unsafe relative path');
  }
  const baseResolved = path.resolve(baseDir);
  const fullResolved = path.resolve(baseResolved, rel);
  if (fullResolved !== baseResolved && !fullResolved.startsWith(baseResolved + path.sep)) {
    throw new Error(`Path escapes allowed directory: ${unsafeRelPath}`);
  }
  return fullResolved;
}

export function computeBufferSha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function computeFileSha256(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    return computeBufferSha256(fs.readFileSync(filePath));
  } catch {
    return null;
  }
}

export function verifySha256(expectedHex: string, actualHex: string): boolean {
  const e = String(expectedHex || '').trim().toLowerCase();
  const a = String(actualHex || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(e) || !/^[a-f0-9]{64}$/.test(a)) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(e, 'hex'), Buffer.from(a, 'hex'));
}

export function isDisallowedExecutableForStatic(relPath: string, category: UpdateFileCategory): boolean {
  const ext = path.extname(relPath).toLowerCase();
  if (category === 'A_STATIC_NO_BUILD' && ['.sh', '.exe', '.bat', '.cmd', '.ps1', '.dll', '.so'].includes(ext)) {
    return true;
  }
  return false;
}

export function getManifestSigningSecret(): string {
  const envSecret = String(process.env.SMART_UPDATE_SIGNING_SECRET || '').trim();
  if (envSecret.length >= 16) return envSecret;
  if (cachedSigningSecret) return cachedSigningSecret;
  try {
    if (fs.existsSync(SIGNING_KEY_FILE)) {
      const diskKey = fs.readFileSync(SIGNING_KEY_FILE, 'utf8').trim();
      if (diskKey.length >= 32) {
        cachedSigningSecret = diskKey;
        return diskKey;
      }
    }
    fs.mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SIGNING_KEY_FILE, generated + '\n', { mode: 0o600 });
    cachedSigningSecret = generated;
    return generated;
  } catch {
    cachedSigningSecret = crypto.randomBytes(32).toString('hex');
    return cachedSigningSecret;
  }
}

export function canonicalizeManifestPayload(manifest: Record<string, unknown>): string {
  const clone: Record<string, unknown> = { ...manifest };
  delete clone.signature;
  delete clone.signatureAlgorithm;
  delete clone.signedAt;

  const sortValue = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(sortValue);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(val as Record<string, unknown>).sort()) {
        out[k] = sortValue((val as Record<string, unknown>)[k]);
      }
      return out;
    }
    return val;
  };
  return JSON.stringify(sortValue(clone));
}

export function signManifestPayload(manifest: Record<string, unknown>): string {
  const secret = getManifestSigningSecret();
  return crypto.createHmac('sha256', secret).update(canonicalizeManifestPayload(manifest)).digest('hex');
}

export function verifyManifestSignature(manifest: Record<string, unknown>): { valid: boolean; reason?: string } {
  const sig = String(manifest.signature || '').trim().toLowerCase();
  if (!sig) return { valid: false, reason: 'ไม่พบลายเซ็นดิจิทัลของ Manifest' };
  if (!/^[a-f0-9]{64}$/.test(sig)) return { valid: false, reason: 'รูปแบบลายเซ็นไม่ถูกต้อง' };
  const expected = signManifestPayload(manifest);
  const ok = crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  return ok ? { valid: true } : { valid: false, reason: 'ลายเซ็นดิจิทัลไม่ตรงกับข้อมูล (Manifest อาจถูกแก้ไข)' };
}

export interface EncryptedSecretRecord {
  alg: 'aes-256-gcm';
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
}

function deriveTokenKey(): Buffer {
  return crypto.createHash('sha256').update(`edms-saraban-su-pat-v1:${getManifestSigningSecret()}`).digest();
}

export function encryptSecretValue(plainText: string): EncryptedSecretRecord {
  const key = deriveTokenKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('hex'),
    authTag: cipher.getAuthTag().toString('hex'),
    ciphertext: encrypted.toString('hex'),
    updatedAt: new Date().toISOString(),
  };
}

export function decryptSecretValue(record: EncryptedSecretRecord | null | undefined): string | null {
  if (!record || record.alg !== 'aes-256-gcm' || !record.iv || !record.authTag || !record.ciphertext) {
    return null;
  }
  try {
    const key = deriveTokenKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(record.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(record.authTag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function maskSecret(value: string): string {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '••••••••';
  const prefix = trimmed.startsWith('github_pat_')
    ? 'github_pat_'
    : trimmed.startsWith('ghp_')
    ? 'ghp_'
    : trimmed.slice(0, 4);
  return `${prefix}••••${trimmed.slice(-4)}`;
}

// Sliding-window rate limiter for Smart Update mutating operations
const rateBuckets = new Map<string, number[]>();

export function smartUpdateRateLimit(maxRequests = 40, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'local').split(',')[0].trim();
    const key = `${ip}:${req.path}`;
    const now = Date.now();
    const arr = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (arr.length >= maxRequests) {
      res.status(429).json({
        success: false,
        error: 'คำขออัปเดตถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
      });
      return;
    }
    arr.push(now);
    rateBuckets.set(key, arr);
    if (rateBuckets.size > 500) {
      for (const [k, v] of rateBuckets.entries()) {
        if (!v.some((ts) => now - ts < windowMs)) rateBuckets.delete(k);
      }
    }
    next();
  };
}
