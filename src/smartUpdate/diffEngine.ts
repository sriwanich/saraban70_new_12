import fs from 'fs';
import { computeBufferSha256 } from './security';
import type { DiffLineItem, FileDiffResult } from './types';

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.pdf', '.zip', '.tar', '.gz', '.tgz', '.7z', '.rar',
  '.mp3', '.mp4', '.wav', '.ogg', '.webm', '.mov',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.db', '.sqlite',
]);

export function isProbablyBinaryBuffer(filePath: string, buf: Buffer): boolean {
  const lower = String(filePath || '').toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot !== -1 && BINARY_EXTENSIONS.has(lower.slice(dot))) return true;
  const sampleLen = Math.min(buf.length, 4096);
  if (sampleLen === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0) return true;
    if (b < 7 || (b > 14 && b < 32)) suspicious++;
  }
  return suspicious / sampleLen > 0.15;
}

export function readFileBufferSafe(absPath: string, maxBytes = 2 * 1024 * 1024): Buffer | null {
  try {
    if (!fs.existsSync(absPath)) return null;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return fs.readFileSync(absPath);
  } catch {
    return null;
  }
}

interface RawOp {
  type: 'context' | 'add' | 'del';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

function splitLinesNormalized(text: string): string[] {
  if (!text) return [];
  const arr = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (arr.length > 0 && arr[arr.length - 1] === '') arr.pop();
  return arr;
}

function computeLineOps(oldLines: string[], newLines: string[]): { ops: RawOp[]; truncated: boolean } {
  const n = oldLines.length;
  const m = newLines.length;

  let prefix = 0;
  while (prefix < n && prefix < m && oldLines[prefix] === newLines[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    oldLines[n - 1 - suffix] === newLines[m - 1 - suffix]
  ) {
    suffix++;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: 'context', oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
  }

  const midOld = oldLines.slice(prefix, n - suffix);
  const midNew = newLines.slice(prefix, m - suffix);
  const midN = midOld.length;
  const midM = midNew.length;
  let truncated = false;

  if (midN === 0 && midM > 0) {
    for (let j = 0; j < midM; j++) {
      ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
    }
  } else if (midM === 0 && midN > 0) {
    for (let i = 0; i < midN; i++) {
      ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
    }
  } else if (midN > 0 && midM > 0) {
    if (midN * midM <= 1_800_000) {
      const cols = midM + 1;
      const dp = new Int32Array((midN + 1) * cols);
      for (let i = midN - 1; i >= 0; i--) {
        const rowOff = i * cols;
        const nextRowOff = (i + 1) * cols;
        const a = midOld[i];
        for (let j = midM - 1; j >= 0; j--) {
          if (a === midNew[j]) {
            dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
          } else {
            const down = dp[nextRowOff + j];
            const right = dp[rowOff + j + 1];
            dp[rowOff + j] = down >= right ? down : right;
          }
        }
      }
      let i = 0;
      let j = 0;
      while (i < midN && j < midM) {
        if (midOld[i] === midNew[j]) {
          ops.push({ type: 'context', oldLine: prefix + i + 1, newLine: prefix + j + 1, text: midOld[i] });
          i++;
          j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
          ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
          i++;
        } else {
          ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
          j++;
        }
      }
      while (i < midN) {
        ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
        i++;
      }
      while (j < midM) {
        ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
        j++;
      }
    } else {
      truncated = true;
      const maxFallback = 500;
      for (let i = 0; i < Math.min(midN, maxFallback); i++) {
        ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
      }
      for (let j = 0; j < Math.min(midM, maxFallback); j++) {
        ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
      }
    }
  }

  for (let k = 0; k < suffix; k++) {
    ops.push({
      type: 'context',
      oldLine: n - suffix + k + 1,
      newLine: m - suffix + k + 1,
      text: oldLines[n - suffix + k],
    });
  }

  return { ops, truncated };
}

function collapseWithContext(ops: RawOp[], contextLines = 3, maxLines = 1200): { lines: DiffLineItem[]; truncated: boolean } {
  const changedIndices: number[] = [];
  ops.forEach((op, idx) => {
    if (op.type !== 'context') changedIndices.push(idx);
  });

  if (changedIndices.length === 0) {
    return {
      lines: ops.slice(0, 60).map((o) => ({ ...o })),
      truncated: ops.length > 60,
    };
  }

  const keep = new Uint8Array(ops.length);
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    for (let i = start; i <= end; i++) keep[i] = 1;
  }

  const out: DiffLineItem[] = [];
  let inGap = false;
  for (let i = 0; i < ops.length; i++) {
    if (keep[i]) {
      inGap = false;
      out.push(ops[i]);
      if (out.length >= maxLines) {
        return { lines: out, truncated: true };
      }
    } else if (!inGap) {
      inGap = true;
      out.push({ type: 'hunk', oldLine: null, newLine: null, text: '···' });
    }
  }
  return { lines: out, truncated: false };
}

export function buildFileDiffFromBuffers(
  relPath: string,
  oldBuf: Buffer | null,
  newBuf: Buffer | null
): FileDiffResult {
  const oldSize = oldBuf ? oldBuf.length : 0;
  const newSize = newBuf ? newBuf.length : 0;
  const oldSha256 = oldBuf ? computeBufferSha256(oldBuf) : null;
  const newSha256 = newBuf ? computeBufferSha256(newBuf) : null;

  let action: FileDiffResult['action'] = 'unchanged';
  if (!oldBuf && newBuf) action = 'add';
  else if (oldBuf && !newBuf) action = 'delete';
  else if (oldSha256 !== newSha256) action = 'modify';

  const isBinary =
    (oldBuf ? isProbablyBinaryBuffer(relPath, oldBuf) : false) ||
    (newBuf ? isProbablyBinaryBuffer(relPath, newBuf) : false);

  if (isBinary) {
    return {
      path: relPath,
      action,
      isBinary: true,
      truncated: false,
      notice: 'ไฟล์ไบนารี/รูปภาพ/ฟอนต์ แสดงเฉพาะขนาดและ SHA-256 checksum',
      oldSize,
      newSize,
      oldSha256,
      newSha256,
      stats: { added: 0, removed: 0, oldLines: 0, newLines: 0 },
      lines: [],
    };
  }

  const oldLines = oldBuf ? splitLinesNormalized(oldBuf.toString('utf8')) : [];
  const newLines = newBuf ? splitLinesNormalized(newBuf.toString('utf8')) : [];
  const { ops, truncated: dpTruncated } = computeLineOps(oldLines, newLines);
  const { lines, truncated: outTruncated } = collapseWithContext(ops, 3, 1200);

  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.type === 'add') added++;
    if (op.type === 'del') removed++;
  }

  return {
    path: relPath,
    action,
    isBinary: false,
    truncated: dpTruncated || outTruncated,
    notice: dpTruncated || outTruncated ? 'ไฟล์มีขนาดใหญ่ ระบบแสดงเฉพาะบางส่วนของความแตกต่าง' : undefined,
    oldSize,
    newSize,
    oldSha256,
    newSha256,
    stats: {
      added,
      removed,
      oldLines: oldLines.length,
      newLines: newLines.length,
    },
    lines,
  };
}
