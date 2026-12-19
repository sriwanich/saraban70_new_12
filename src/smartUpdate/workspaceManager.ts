import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as tar from 'tar';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  releaseUpdateLock,
} from './backupAndLock';
import { buildFileDiffFromBuffers, isProbablyBinaryBuffer, readFileBufferSafe } from './diffEngine';
import {
  APP_ROOT,
  classifyFileCategory,
  computeBufferSha256,
  computeFileSha256,
  formatBangkokDateTime,
  isDisallowedExecutableForStatic,
  isProtectedPath,
  normalizeUnixRelPath,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
} from './security';
import type { FileDiffResult, StagedArchiveItem, StagedArchivePreview, WorkspaceFileEntry } from './types';

const UPLOAD_STAGING_DIR = path.join(SMART_UPDATES_ROOT, 'staging', 'uploads');
const MAX_EDIT_BYTES = 1024 * 1024; // 1 MB
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MB

const BROWSE_SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'uploads', 'smart-updates', 'backups', 'tmp']);
const EDITABLE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css', '.html', '.md', '.sql', '.txt', '.svg', '.yml', '.yaml',
]);

function ensureStagingDir(): void {
  if (!fs.existsSync(UPLOAD_STAGING_DIR)) {
    fs.mkdirSync(UPLOAD_STAGING_DIR, { recursive: true });
  }
}

export function writeAtomicConfinedFile(
  relPath: string,
  data: Buffer
): { absPath: string; sha256: string; existed: boolean } {
  const normalized = normalizeUnixRelPath(relPath);
  if (!normalized || isProtectedPath(normalized)) {
    throw new Error(`ไม่อนุญาตให้แก้ไขไฟล์ที่ถูกป้องกัน: ${relPath}`);
  }
  const category = classifyFileCategory(normalized);
  if (isDisallowedExecutableForStatic(normalized, category)) {
    throw new Error(`ไม่อนุญาตให้อัปโหลดไฟล์ executable ในหมวด static: ${normalized}`);
  }
  const absPath = resolveConfinedPath(APP_ROOT, normalized);
  const existed = fs.existsSync(absPath);
  const dir = path.dirname(absPath);
  const tmp = `${absPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, absPath);
  } catch (err: any) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    const code = String(err?.code || '');
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
      throw new Error(`ไม่มีสิทธิ์เขียนไฟล์ "${normalized}" (${code}) — กรุณาปรับสิทธิ์โฟลเดอร์โปรเจกต์บนเซิร์ฟเวอร์ให้ Node.js เขียนได้`);
    }
    throw new Error(`ไม่สามารถเขียนไฟล์ "${normalized}" ได้: ${err?.message || err}`);
  }
  return { absPath, sha256: computeBufferSha256(data), existed };
}

export function listEditableWorkspaceFiles(maxEntries = 300): WorkspaceFileEntry[] {
  const out: WorkspaceFileEntry[] = [];
  const walk = (dir: string, relBase: string) => {
    if (out.length >= maxEntries) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (out.length >= maxEntries) break;
      if (ent.isSymbolicLink()) continue;
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (BROWSE_SKIP_DIRS.has(ent.name)) continue;
        walk(path.join(dir, ent.name), rel);
      } else if (ent.isFile()) {
        const normalized = normalizeUnixRelPath(rel);
        if (!normalized) continue;
        const stat = fs.statSync(path.join(dir, ent.name));
        const ext = path.extname(ent.name).toLowerCase();
        const isProtected = isProtectedPath(normalized);
        out.push({
          path: normalized,
          name: ent.name,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          category: classifyFileCategory(normalized),
          editable: !isProtected && EDITABLE_EXTS.has(ext) && stat.size <= MAX_EDIT_BYTES,
          protected: isProtected,
        });
      }
    }
  };
  walk(APP_ROOT, '');
  return out;
}

export function readWorkspaceTextFile(rawRelPath: string): {
  ok: boolean;
  path: string;
  category: string;
  editable: boolean;
  content?: string;
  sha256?: string;
  size?: number;
  error?: string;
} {
  const normalized = normalizeUnixRelPath(rawRelPath);
  if (!normalized) return { ok: false, path: '', category: 'F_PROTECTED', editable: false, error: 'เส้นทางไฟล์ไม่ถูกต้อง' };
  const category = classifyFileCategory(normalized);
  if (isProtectedPath(normalized)) {
    return { ok: false, path: normalized, category, editable: false, error: 'ไฟล์นี้ถูกป้องกัน (Protected) ไม่สามารถเปิดดูหรือแก้ไขผ่าน Smart Update ได้' };
  }
  const absPath = resolveConfinedPath(APP_ROOT, normalized);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    return { ok: false, path: normalized, category, editable: false, error: 'ไม่พบไฟล์ที่ระบุ' };
  }
  const buf = fs.readFileSync(absPath);
  if (buf.length > MAX_EDIT_BYTES) {
    return { ok: false, path: normalized, category, editable: false, error: 'ไฟล์มีขนาดใหญ่เกิน 1 MB' };
  }
  if (isProbablyBinaryBuffer(normalized, buf)) {
    return { ok: false, path: normalized, category, editable: false, error: 'ไม่สามารถเปิดไฟล์ไบนารีในตัวแก้ไขข้อความได้' };
  }
  return {
    ok: true,
    path: normalized,
    category,
    editable: EDITABLE_EXTS.has(path.extname(normalized).toLowerCase()),
    content: buf.toString('utf8'),
    sha256: computeBufferSha256(buf),
    size: buf.length,
  };
}

export function diffWorkspaceTextFile(rawRelPath: string, proposedContent: string): FileDiffResult {
  const normalized = normalizeUnixRelPath(rawRelPath);
  if (!normalized || isProtectedPath(normalized)) {
    throw new Error('เส้นทางไฟล์ถูกป้องกันหรือไม่ถูกต้อง');
  }
  const absPath = resolveConfinedPath(APP_ROOT, normalized);
  const oldBuf = readFileBufferSafe(absPath, MAX_EDIT_BYTES);
  const newBuf = Buffer.from(proposedContent, 'utf8');
  return buildFileDiffFromBuffers(normalized, oldBuf, newBuf);
}

export async function saveWorkspaceFileSafely(options: {
  relPath: string;
  content: string;
  actor: string;
  note?: string;
}): Promise<{ ok: boolean; sha256?: string; backupId?: string; category?: string; requiresRestart?: boolean; message: string }> {
  const normalized = normalizeUnixRelPath(options.relPath);
  if (!normalized || isProtectedPath(normalized)) {
    return { ok: false, message: 'ไม่อนุญาตให้แก้ไขไฟล์ที่ถูกป้องกัน (Protected)' };
  }
  const lock = acquireUpdateLock(`edit-file:${normalized}`, options.actor);
  if (!lock.ok) return { ok: false, message: lock.message || 'ระบบถูก lock อยู่' };

  try {
    const data = Buffer.from(String(options.content ?? ''), 'utf8');
    if (data.length > MAX_EDIT_BYTES) {
      return { ok: false, message: 'ขนาดไฟล์เกินขีดจำกัด 1 MB' };
    }
    const backup = await createPreUpdateSnapshotBackup('workspace-edit', [normalized], options.note || `สำรองก่อนแก้ไข ${normalized}`);
    const written = writeAtomicConfinedFile(normalized, data);
    const category = classifyFileCategory(normalized);
    const requiresRestart = category === 'D_CORE_WORKER';

    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'WORKSPACE_FILE_SAVED',
      actor: options.actor,
      detail: `บันทึกไฟล์ ${normalized} (${category}) สำเร็จ พร้อม Backup ${backup.backupId}`,
    });

    return {
      ok: true,
      sha256: written.sha256,
      backupId: backup.backupId,
      category,
      requiresRestart,
      message: requiresRestart
        ? `บันทึกไฟล์ ${normalized} สำเร็จ (ไฟล์ Core — แนะนำให้ Build/Restart เซิร์ฟเวอร์)`
        : category === 'B_PARTIAL_BUILD'
        ? `บันทึกไฟล์ ${normalized} สำเร็จ (ไฟล์ Frontend — แนะนำให้รัน Build เพื่อให้มีผลบน Production)`
        : `บันทึกไฟล์ ${normalized} สำเร็จพร้อมใช้งานทันที`,
    };
  } catch (err: any) {
    return { ok: false, message: err?.message || 'บันทึกไฟล์ไม่สำเร็จ' };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

export async function stageUploadedArchive(options: {
  fileName: string;
  buffer: Buffer;
  actor: string;
}): Promise<{ ok: boolean; preview?: StagedArchivePreview; message: string }> {
  ensureStagingDir();
  if (!options.buffer || options.buffer.length === 0) {
    return { ok: false, message: 'ไฟล์ว่างเปล่า' };
  }
  if (options.buffer.length > MAX_ARCHIVE_BYTES) {
    return { ok: false, message: 'ขนาดแพ็กเกจเกิน 50 MB' };
  }
  const lower = options.fileName.toLowerCase();
  if (!lower.endsWith('.tar.gz') && !lower.endsWith('.tgz')) {
    return { ok: false, message: 'รองรับเฉพาะไฟล์แพ็กเกจ .tar.gz หรือ .tgz เท่านั้น' };
  }

  const stagingId = `upl-${crypto.randomBytes(6).toString('hex')}`;
  const stageDir = resolveConfinedPath(UPLOAD_STAGING_DIR, stagingId);
  const archiveFile = path.join(stageDir, 'package.tar.gz');
  const extractDir = path.join(stageDir, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });
  fs.writeFileSync(archiveFile, options.buffer);

  try {
    await tar.extract({
      file: archiveFile,
      cwd: extractDir,
      filter: (entryPath, entry) => {
        if ((entry as any).type === 'SymbolicLink' || (entry as any).type === 'Link') {
          return false;
        }
        const rel = normalizeUnixRelPath(entryPath);
        return Boolean(rel);
      },
    });
  } catch (err: any) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    return { ok: false, message: `ไม่สามารถแตกไฟล์แพ็กเกจได้: ${err?.message || 'invalid archive'}` };
  }

  const items: StagedArchiveItem[] = [];
  let addCount = 0;
  let modifyCount = 0;
  let unchangedCount = 0;
  let blockedCount = 0;

  const walk = (dir: string, relBase: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isSymbolicLink()) continue;
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, rel);
      } else if (ent.isFile()) {
        const normalized = normalizeUnixRelPath(rel);
        if (!normalized) continue;
        const category = classifyFileCategory(normalized);
        const buf = fs.readFileSync(full);
        const sha256 = computeBufferSha256(buf);
        if (isProtectedPath(normalized) || isDisallowedExecutableForStatic(normalized, category)) {
          blockedCount++;
          items.push({
            path: normalized,
            category,
            size: buf.length,
            sha256,
            action: 'unchanged',
            blocked: true,
            reason: isProtectedPath(normalized) ? 'Protected path' : 'Disallowed executable',
          });
          continue;
        }
        const localAbs = resolveConfinedPath(APP_ROOT, normalized);
        const localSha = computeFileSha256(localAbs);
        let action: StagedArchiveItem['action'] = 'add';
        if (!localSha) {
          action = 'add';
          addCount++;
        } else if (localSha !== sha256) {
          action = 'modify';
          modifyCount++;
        } else {
          action = 'unchanged';
          unchangedCount++;
        }
        items.push({ path: normalized, category, size: buf.length, sha256, action });
      }
    }
  };
  walk(extractDir, '');

  const preview: StagedArchivePreview = {
    stagingId,
    fileName: path.basename(options.fileName),
    createdAt: formatBangkokDateTime(),
    totalFiles: items.length,
    items,
    counts: { add: addCount, modify: modifyCount, unchanged: unchangedCount, blocked: blockedCount },
  };
  fs.writeFileSync(path.join(stageDir, 'preview.json'), JSON.stringify(preview, null, 2), 'utf8');

  appendUpdateLog({
    category: 'update',
    level: 'info',
    action: 'ARCHIVE_STAGED',
    actor: options.actor,
    detail: `Stage แพ็กเกจ ${preview.fileName} (${addCount} เพิ่ม, ${modifyCount} แก้ไข, ${blockedCount} บล็อก)`,
  });

  return { ok: true, preview, message: 'ตรวจสอบแพ็กเกจสำเร็จ พร้อมยืนยันการติดตั้ง' };
}

export async function commitStagedArchive(options: {
  stagingId: string;
  actor: string;
}): Promise<{ ok: boolean; appliedCount: number; backupId?: string; message: string }> {
  const safeId = String(options.stagingId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return { ok: false, appliedCount: 0, message: 'stagingId ไม่ถูกต้อง' };
  const stageDir = resolveConfinedPath(UPLOAD_STAGING_DIR, safeId);
  const previewPath = path.join(stageDir, 'preview.json');
  const extractDir = path.join(stageDir, 'extracted');
  if (!fs.existsSync(previewPath) || !fs.existsSync(extractDir)) {
    return { ok: false, appliedCount: 0, message: 'ไม่พบข้อมูล Staging หรือหมดอายุแล้ว' };
  }

  const lock = acquireUpdateLock(`commit-upload:${safeId}`, options.actor);
  if (!lock.ok) return { ok: false, appliedCount: 0, message: lock.message || 'ระบบถูก lock อยู่' };

  try {
    const preview = JSON.parse(fs.readFileSync(previewPath, 'utf8')) as StagedArchivePreview;
    const toApply = preview.items.filter((i) => !i.blocked && (i.action === 'add' || i.action === 'modify'));
    const backup = await createPreUpdateSnapshotBackup(
      'upload-commit',
      toApply.filter((i) => i.action === 'modify').map((i) => i.path),
      `สำรองก่อนติดตั้งแพ็กเกจ ${preview.fileName}`
    );

    let appliedCount = 0;
    for (const item of toApply) {
      const src = resolveConfinedPath(extractDir, item.path);
      if (!fs.existsSync(src)) continue;
      const buf = fs.readFileSync(src);
      writeAtomicConfinedFile(item.path, buf);
      appliedCount++;
    }

    fs.rmSync(stageDir, { recursive: true, force: true });

    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'ARCHIVE_COMMITTED',
      actor: options.actor,
      detail: `ติดตั้งแพ็กเกจ ${preview.fileName} สำเร็จ ${appliedCount} ไฟล์ (Backup: ${backup.backupId})`,
    });

    return {
      ok: true,
      appliedCount,
      backupId: backup.backupId,
      message: `ติดตั้งไฟล์จากแพ็กเกจสำเร็จ ${appliedCount} ไฟล์`,
    };
  } catch (err: any) {
    return { ok: false, appliedCount: 0, message: err?.message || 'ติดตั้งแพ็กเกจไม่สำเร็จ' };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}
