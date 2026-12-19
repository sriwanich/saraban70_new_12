import fs from 'fs';
import path from 'path';
import {
  APP_ROOT,
  categoryToTarget,
  classifyFileCategory,
  computeFileSha256,
  formatBangkokDateTime,
  isProtectedPath,
  normalizeUnixRelPath,
  resolveConfinedPath,
  signManifestPayload,
  SMART_UPDATES_ROOT,
  verifyManifestSignature,
} from './security';
import { mysqlUpsertManifest } from './mysqlStore';
import type { ManifestFileEntry, UpdateFileCategory, UpdateManifest } from './types';

const MANIFESTS_DIR = path.join(SMART_UPDATES_ROOT, 'manifests');

const SCAN_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.github',
  '.vscode',
  'uploads',
  'smart-updates',
  'backups',
  'tmp',
  'dist',
]);

function ensureManifestsDir(): void {
  if (!fs.existsSync(MANIFESTS_DIR)) {
    fs.mkdirSync(MANIFESTS_DIR, { recursive: true });
  }
}

function walkWorkspaceFiles(
  rootDir: string,
  relBase = '',
  out: string[] = [],
  maxFiles = 1200
): string[] {
  if (out.length >= maxFiles) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= maxFiles) break;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (SCAN_SKIP_DIRS.has(entry.name)) continue;
      walkWorkspaceFiles(path.join(rootDir, entry.name), rel, out, maxFiles);
    } else if (entry.isFile()) {
      const normalized = normalizeUnixRelPath(rel);
      if (normalized && !isProtectedPath(normalized)) {
        out.push(normalized);
      }
    }
  }
  return out;
}

export interface ManifestValidationReport {
  valid: boolean;
  signatureValid: boolean;
  errors: string[];
  warnings: string[];
  checkedFiles: number;
  mismatchedFiles: string[];
}

export function buildSignedWorkspaceManifest(options: {
  version: string;
  description?: string;
  scope?: UpdateManifest['scope'];
  compareAgainst?: UpdateManifest | null;
}): UpdateManifest {
  ensureManifestsDir();
  const scope = options.scope || 'all';
  const prevMap = new Map<string, string>();
  if (options.compareAgainst?.files) {
    for (const f of options.compareAgainst.files) {
      prevMap.set(f.path, f.sha256);
    }
  }

  const relPaths = walkWorkspaceFiles(APP_ROOT);
  const files: ManifestFileEntry[] = [];
  let addCount = 0;
  let modifyCount = 0;
  let unchangedCount = 0;

  for (const rel of relPaths) {
    const category: UpdateFileCategory = classifyFileCategory(rel);
    if (category === 'F_PROTECTED') continue;
    if (scope === 'static' && category !== 'A_STATIC_NO_BUILD') continue;
    if (scope === 'frontend' && category !== 'A_STATIC_NO_BUILD' && category !== 'B_PARTIAL_BUILD') continue;
    if (scope === 'core' && category !== 'D_CORE_WORKER' && category !== 'C_RUNTIME_PLUGIN') continue;
    if (scope === 'config' && category !== 'E_CONFIG_RELOAD') continue;

    let absPath: string;
    try {
      absPath = resolveConfinedPath(APP_ROOT, rel);
    } catch {
      continue;
    }
    const stat = fs.statSync(absPath);
    if (stat.size > 10 * 1024 * 1024) continue; // skip >10MB binaries in manifest scan
    const sha256 = computeFileSha256(absPath);
    if (!sha256) continue;

    let action: ManifestFileEntry['action'] = 'add';
    if (prevMap.size > 0) {
      const prevSha = prevMap.get(rel);
      if (!prevSha) {
        action = 'add';
        addCount++;
      } else if (prevSha !== sha256) {
        action = 'modify';
        modifyCount++;
      } else {
        action = 'unchanged';
        unchangedCount++;
      }
    } else {
      action = 'unchanged';
      unchangedCount++;
    }

    files.push({
      path: rel,
      sha256,
      size: stat.size,
      action,
      category,
      target: categoryToTarget(category, rel),
    });
  }

  let deleteCount = 0;
  if (prevMap.size > 0) {
    const currentSet = new Set(files.map((f) => f.path));
    for (const prev of options.compareAgainst!.files) {
      if (!currentSet.has(prev.path)) {
        files.push({ ...prev, action: 'delete' });
        deleteCount++;
      }
    }
  }

  const releaseId = `rel-${options.version.replace(/[^a-zA-Z0-9._-]/g, '')}-${Date.now().toString(36)}`;
  const unsigned: Omit<UpdateManifest, 'signature' | 'signatureAlgorithm' | 'signedAt'> = {
    version: options.version,
    release_id: releaseId,
    created_at: formatBangkokDateTime(),
    description: options.description || 'Signed workspace release manifest',
    scope,
    frontend: {
      version: options.version,
      strategy: scope === 'static' ? 'incremental' : 'vite-rebuild',
    },
    backend: {
      version: options.version,
      strategy: scope === 'core' || scope === 'all' ? 'server-restart' : 'none',
    },
    compatibility: {
      minNodeVersion: process.version,
      appName: 'EDMS Saraban',
    },
    files,
    counts: {
      total: files.length,
      add: addCount,
      modify: modifyCount,
      delete: deleteCount,
      unchanged: unchangedCount,
    },
    rollback: true,
  };

  const signature = signManifestPayload(unsigned as unknown as Record<string, unknown>);
  return {
    ...unsigned,
    signature,
    signatureAlgorithm: 'hmac-sha256',
    signedAt: new Date().toISOString(),
  };
}

export function saveManifestRecord(manifest: UpdateManifest): string {
  ensureManifestsDir();
  const safeId = manifest.release_id.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = resolveConfinedPath(MANIFESTS_DIR, `${safeId}.json`);
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
  void mysqlUpsertManifest(manifest);
  return filePath;
}

export function listSavedManifests(limit = 15): UpdateManifest[] {
  ensureManifestsDir();
  try {
    const names = fs
      .readdirSync(MANIFESTS_DIR)
      .filter((n) => n.endsWith('.json'))
      .map((n) => ({ name: n, mtime: fs.statSync(path.join(MANIFESTS_DIR, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit);
    const results: UpdateManifest[] = [];
    for (const item of names) {
      try {
        results.push(JSON.parse(fs.readFileSync(path.join(MANIFESTS_DIR, item.name), 'utf8')) as UpdateManifest);
      } catch {
        // skip corrupt manifest
      }
    }
    return results;
  } catch {
    return [];
  }
}

export function getSavedManifestById(releaseId: string): UpdateManifest | null {
  ensureManifestsDir();
  const safeId = String(releaseId || '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!safeId) return null;
  try {
    const filePath = resolveConfinedPath(MANIFESTS_DIR, `${safeId}.json`);
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as UpdateManifest;
  } catch {
    return null;
  }
}

export function validateUpdateManifest(manifest: Partial<UpdateManifest>, verifyDisk = false): ManifestValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const mismatchedFiles: string[] = [];
  let checkedFiles = 0;

  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, signatureValid: false, errors: ['รูปแบบ Manifest ไม่ถูกต้อง'], warnings, checkedFiles, mismatchedFiles };
  }
  if (!manifest.version) errors.push('ไม่พบฟิลด์ version');
  if (!manifest.release_id) errors.push('ไม่พบฟิลด์ release_id');
  if (!Array.isArray(manifest.files)) errors.push('ไม่พบรายการไฟล์ files');

  const sigCheck = verifyManifestSignature(manifest as Record<string, unknown>);
  if (!sigCheck.valid) {
    errors.push(sigCheck.reason || 'ลายเซ็นไม่ถูกต้อง');
  }

  if (Array.isArray(manifest.files)) {
    for (const f of manifest.files) {
      if (!f.path || !f.sha256) {
        errors.push(`รายการไฟล์ข้อมูลไม่ครบ: ${f.path || '(empty)'}`);
        continue;
      }
      if (isProtectedPath(f.path)) {
        warnings.push(`พบไฟล์ที่ถูกป้องกัน (Protected): ${f.path}`);
        continue;
      }
      if (verifyDisk && f.action !== 'delete') {
        checkedFiles++;
        try {
          const abs = resolveConfinedPath(APP_ROOT, f.path);
          const actual = computeFileSha256(abs);
          if (!actual || actual !== f.sha256.toLowerCase()) {
            mismatchedFiles.push(f.path);
          }
        } catch {
          mismatchedFiles.push(f.path);
        }
      }
    }
  }

  if (mismatchedFiles.length > 0) {
    warnings.push(`พบไฟล์บนเครื่องที่ไม่ตรงกับ Manifest จำนวน ${mismatchedFiles.length} ไฟล์`);
  }

  return {
    valid: errors.length === 0 && mismatchedFiles.length === 0,
    signatureValid: sigCheck.valid,
    errors,
    warnings,
    checkedFiles,
    mismatchedFiles,
  };
}
