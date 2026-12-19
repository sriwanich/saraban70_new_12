import { appendUpdateLog, getUpdatePolicy, saveUpdatePolicy } from './backupAndLock';
import { checkGithubRemoteUpdates, loadGithubRepoConfig } from './githubUpdater';
import { buildSignedWorkspaceManifest, listSavedManifests, saveManifestRecord } from './manifestEngine';
import { formatBangkokDateTime } from './security';
import { initSmartUpdateMysqlStore, registerMysqlStoreContext } from './mysqlStore';
import type { SmartUpdateContext, UpdateManifest } from './types';

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let cachedManifest: UpdateManifest | null = null;

export function bumpPatchVersion(ver: string): string {
  const clean = String(ver || '3.0.0').replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2] += 1;
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

export async function checkForUpdatesNow(
  ctx: SmartUpdateContext,
  actor = 'system'
): Promise<{
  ok: boolean;
  hasUpdates: boolean;
  currentVersion: string;
  latestVersion: string;
  changedFilesCount: number;
  manifest: UpdateManifest;
  githubChecked: boolean;
}> {
  const rawCurrent = await ctx.getCurrentVersion();
  const currentVersion = String(rawCurrent || '3.0.0').replace(/^v/i, '');
  const previousManifest = listSavedManifests(1)[0] || null;
  const manifest = buildSignedWorkspaceManifest({
    version: previousManifest ? bumpPatchVersion(currentVersion) : currentVersion,
    description: 'Incremental workspace integrity & update check',
    scope: 'all',
    compareAgainst: previousManifest,
  });

  const changedFilesCount = manifest.counts.add + manifest.counts.modify + manifest.counts.delete;
  const hasUpdates = Boolean(previousManifest && changedFilesCount > 0);
  const latestVersion = hasUpdates ? manifest.version : currentVersion;

  if (!previousManifest || hasUpdates) {
    cachedManifest = manifest;
    saveManifestRecord(manifest);
  }

  let githubChecked = false;
  const ghCfg = loadGithubRepoConfig();
  if (ghCfg.enabled && ghCfg.repo) {
    githubChecked = true;
    await checkGithubRemoteUpdates(actor).catch(() => {});
  }

  saveUpdatePolicy({
    lastCheckedAt: formatBangkokDateTime(),
    latestAvailableVersion: latestVersion,
    latestAvailableReleaseId: manifest.release_id,
  });

  appendUpdateLog({
    category: 'update',
    level: 'info',
    action: 'CHECK_FOR_UPDATES',
    actor,
    releaseId: manifest.release_id,
    version: latestVersion,
    detail: hasUpdates
      ? `พบไฟล์เปลี่ยนแปลง ${changedFilesCount} ไฟล์ (Release ${manifest.release_id})`
      : `ระบบตรงกับ Manifest ล่าสุด (v${currentVersion}, ${manifest.counts.total} ไฟล์)`,
  });

  return {
    ok: true,
    hasUpdates,
    currentVersion,
    latestVersion,
    changedFilesCount,
    manifest,
    githubChecked,
  };
}

export function getCachedAvailableManifest(): UpdateManifest | null {
  return cachedManifest || listSavedManifests(1)[0] || null;
}

export function startSmartUpdateScheduler(ctx: SmartUpdateContext): void {
  registerMysqlStoreContext(ctx);
  void initSmartUpdateMysqlStore(ctx);
  if (schedulerTimer) return;
  const runTick = async () => {
    try {
      const policy = getUpdatePolicy();
      if (!policy.autoCheckEnabled) return;
      const rawTs = String(policy.lastCheckedAt || '').trim();
      const normalizedTs = rawTs
        ? /[zZ]|[+-]\d{2}:?\d{2}$/.test(rawTs)
          ? rawTs.replace(' ', 'T')
          : `${rawTs.replace(' ', 'T')}+07:00`
        : '';
      const lastMs = normalizedTs ? new Date(normalizedTs).getTime() : 0;
      const safeLastMs = Number.isFinite(lastMs) ? lastMs : 0;
      const intervalMs = Math.max(5, policy.checkIntervalMinutes || 60) * 60_000;
      if (Date.now() - safeLastMs >= intervalMs) {
        await checkForUpdatesNow(ctx, 'scheduler');
      }
    } catch {
      // non-fatal background tick
    }
  };

  schedulerTimer = setInterval(runTick, 5 * 60_000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
}

export function stopSmartUpdateScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
