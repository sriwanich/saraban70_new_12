import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  acquireUpdateLock,
  BACKUPS_DIR,
  createPreUpdateSnapshotBackup,
  getUpdateLockState,
  getUpdateLogs,
  getUpdatePolicy,
  getUpdateProgress,
  listPreUpdateBackups,
  progressEmitter,
  releaseUpdateLock,
  restorePreUpdateBackup,
  saveUpdatePolicy,
  setProgressOwner,
  updateProgress,
} from './backupAndLock';
import {
  checkGithubRemoteUpdates,
  configureAndTestGithubRepo,
  disconnectGithubRepo,
  getGithubPublicStatus,
  getGithubStagedFileDiff,
  getLatestGithubStagedPreview,
  githubStatusEmitter,
  hydrateGithubStateFromMysqlIfNeeded,
  listAccessibleGithubRepositories,
  listGithubCommits,
  registerGithubContext,
  runProjectBuild,
  stageGithubRepositoryPreview,
  syncAndDeployFromGithub,
  triggerPassengerReload,
} from './githubUpdater';
import {
  buildSignedWorkspaceManifest,
  getSavedManifestById,
  listSavedManifests,
  saveManifestRecord,
  validateUpdateManifest,
} from './manifestEngine';
import { getMigrationsOverview, rollbackMigration, runPendingMigrations } from './migrationManager';
import { resolveConfinedPath, smartUpdateRateLimit } from './security';
import { checkForUpdatesNow, getCachedAvailableManifest } from './updateScheduler';
import {
  commitStagedArchive,
  diffWorkspaceTextFile,
  listEditableWorkspaceFiles,
  readWorkspaceTextFile,
  saveWorkspaceFileSafely,
  stageUploadedArchive,
} from './workspaceManager';
import { getMysqlStorageStats, mysqlFetchLogs, registerMysqlStoreContext } from './mysqlStore';
import type { SmartUpdateContext, UpdateManifest } from './types';

const uploadArchive = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

function summarizeManifest(m: UpdateManifest | null) {
  if (!m) return null;
  return {
    version: m.version,
    release_id: m.release_id,
    created_at: m.created_at,
    description: m.description,
    scope: m.scope,
    counts: m.counts,
    signatureAlgorithm: m.signatureAlgorithm,
    signedAt: m.signedAt,
    signaturePreview: m.signature ? `${m.signature.slice(0, 12)}…${m.signature.slice(-8)}` : null,
  };
}

function parseCookieMap(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function extractToken(req: Request): string | null {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const qToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (qToken) return qToken;
  const cookies = parseCookieMap(req.headers.cookie);
  if (cookies.edms_session) return cookies.edms_session;
  return null;
}

export function createSmartUpdateRouter(ctx: SmartUpdateContext) {
  registerMysqlStoreContext(ctx);
  registerGithubContext(ctx);
  const router = express.Router();

  const requireSmartUpdateAuth = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = extractToken(req);
      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบเพื่อใช้งาน Smart Update Engine',
        });
      }
      const claims = ctx.verifyAuthToken(token);
      if (!claims || !claims.username) {
        return res.status(401).json({
          success: false,
          error: 'เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
        });
      }
      let actor = String(claims.username);
      let role = String(claims.role || 'user');
      if (ctx.resolveSessionUser) {
        const liveUser = await ctx.resolveSessionUser(claims);
        if (!liveUser) {
          return res.status(401).json({
            success: false,
            error: 'ไม่พบบัญชีผู้ใช้งานในระบบ หรือเซสชันสิ้นสุดแล้ว กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
          });
        }
        actor = String(liveUser.username || actor);
        role = String(liveUser.role || role);
      }
      const allowed = await ctx.hasPermission(role, 'manage_smart_updates');
      if (!allowed) {
        return res.status(403).json({
          success: false,
          error: 'ขออภัย คุณไม่มีสิทธิ์เข้าถึงระบบ Smart Update Engine (manage_smart_updates)',
        });
      }
      (req as any).smartUpdateActor = actor;
      (req as any).smartUpdateRole = role;
      next();
    } catch {
      return res.status(401).json({ success: false, error: 'ไม่สามารถตรวจสอบสิทธิ์ได้' });
    }
  };

  // Public lightweight client watcher endpoint (no secrets exposed)
  router.get('/client-version', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const currentVersion = String((await ctx.getCurrentVersion()) || '3.0.0').replace(/^v/i, '');
      const policy = getUpdatePolicy();
      const cached = getCachedAvailableManifest();
      let isAdminCaller = false;
      const token = extractToken(req);
      if (token) {
        const claims = ctx.verifyAuthToken(token);
        if (claims?.username) {
          const liveUser = ctx.resolveSessionUser ? await ctx.resolveSessionUser(claims) : claims;
          const callerRole = liveUser?.role || claims.role;
          if (callerRole) {
            isAdminCaller = await ctx.hasPermission(String(callerRole), 'manage_smart_updates');
          }
        }
      }
      const payload: Record<string, any> = {
        ok: true,
        currentVersion,
        latestVersion: policy.latestAvailableVersion || currentVersion,
        releaseId: policy.latestAvailableReleaseId || cached?.release_id || `v${currentVersion}`,
        maintenanceMode: Boolean(policy.maintenanceMode),
        maintenanceMessage: policy.maintenanceMode ? policy.maintenanceMessage : '',
        timestamp: new Date().toISOString(),
      };
      if (isAdminCaller) {
        const gh = getGithubPublicStatus();
        payload.github = {
          enabled: gh.enabled,
          hasPendingUpdate: gh.hasPendingUpdate,
          repo: gh.repo,
          branch: gh.branch,
          sourceMode: gh.sourceMode,
          shortSha: gh.lastRemoteCommitSha ? gh.lastRemoteCommitSha.slice(0, 7) : null,
          commitMessage: gh.lastRemoteCommitMessage || '',
          releaseTag: gh.lastRemoteReleaseTag || null,
          lastCheckedAt: gh.lastCheckedAt,
        };
      }
      return res.json(payload);
    } catch {
      return res.json({ ok: true, currentVersion: '3.0.0', latestVersion: '3.0.0', maintenanceMode: false });
    }
  });

  // Protected admin endpoints
  router.get('/status', requireSmartUpdateAuth, async (_req: Request, res: Response) => {
    try {
      await hydrateGithubStateFromMysqlIfNeeded();
      const currentVersion = String((await ctx.getCurrentVersion()) || '3.0.0').replace(/^v/i, '');
      const policy = getUpdatePolicy();
      const [migrations, mysqlStorage, dbLogs] = await Promise.all([
        getMigrationsOverview(ctx),
        getMysqlStorageStats(ctx),
        mysqlFetchLogs(undefined, 200),
      ]);
      const manifests = listSavedManifests(12);
      const cached = getCachedAvailableManifest();
      const allLogs = dbLogs && dbLogs.length > 0 ? dbLogs : getUpdateLogs(undefined, 200);

      return res.json({
        success: true,
        currentVersion,
        latestVersion: policy.latestAvailableVersion || currentVersion,
        nodeVersion: process.version,
        nodeUptimeSec: Math.round(process.uptime()),
        mysqlOnline: ctx.isMysqlOnline(),
        mysqlStorage,
        runtimeMode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
        policy,
        lock: getUpdateLockState(),
        progress: getUpdateProgress(),
        backups: listPreUpdateBackups(25),
        manifests: manifests.map((m) => summarizeManifest(m)),
        cachedManifest: summarizeManifest(cached),
        migrations,
        github: getGithubPublicStatus(),
        logs: {
          all: allLogs.slice(0, 80),
          update: allLogs.filter((l) => l.category === 'update').slice(0, 50),
          deployment: allLogs.filter((l) => l.category === 'deployment').slice(0, 50),
          error: allLogs.filter((l) => l.category === 'error').slice(0, 50),
          security: allLogs.filter((l) => l.category === 'security').slice(0, 50),
        },
        fileCategoriesSummary: [
          { code: 'A', label: 'Static (ไม่ต้อง Build)', target: 'public/*, dist/assets/*, *.md', restart: false },
          { code: 'B', label: 'Frontend (Vite Build)', target: 'src/*, index.html, vite.config.ts', restart: false },
          { code: 'C', label: 'Runtime Plugin', target: 'plugins/*, *.mjs', restart: false },
          { code: 'D', label: 'Backend Core (Hot-Reload)', target: 'src/smartUpdate/* (ไม่ต้อง Restart), migrations/*, server.ts', restart: false },
          { code: 'E', label: 'Configuration', target: 'smart-updates/config/*', restart: false },
          { code: 'F', label: 'Protected (ห้ามแก้ไข)', target: '.env*, uploads/*, keys/*, db_store.json', restart: false },
        ],
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'ไม่สามารถโหลดสถานะ Smart Update ได้' });
    }
  });

  // SSE Progress Stream
  router.get('/progress/stream', requireSmartUpdateAuth, (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (data: unknown) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };
    send(getUpdateProgress());

    const handler = (state: unknown) => send(state);
    progressEmitter.on('progress', handler);
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 25_000);
    if (typeof keepAlive.unref === 'function') keepAlive.unref();

    req.on('close', () => {
      clearInterval(keepAlive);
      progressEmitter.off('progress', handler);
    });
  });

  // SSE GitHub Status Stream
  router.get('/github/stream', requireSmartUpdateAuth, (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ reason: 'initial', status: getGithubPublicStatus() })}\n\n`);
    const handler = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    githubStatusEmitter.on('status', handler);
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 25_000);
    if (typeof keepAlive.unref === 'function') keepAlive.unref();

    req.on('close', () => {
      clearInterval(keepAlive);
      githubStatusEmitter.off('status', handler);
    });
  });

  // Check updates
  router.post('/check', requireSmartUpdateAuth, smartUpdateRateLimit(20, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const result = await checkForUpdatesNow(ctx, actor);
    return res.json({
      success: true,
      ...result,
      manifest: summarizeManifest(result.manifest),
    });
  });

  // Generate & Verify Manifest
  router.post('/manifest/generate', requireSmartUpdateAuth, smartUpdateRateLimit(15, 60_000), async (req: Request, res: Response) => {
    try {
      const currentVersion = String((await ctx.getCurrentVersion()) || '3.0.0').replace(/^v/i, '');
      const version = String(req.body?.version || currentVersion).trim();
      const description = String(req.body?.description || 'Manual signed workspace manifest').trim();
      const scope = (['all', 'frontend', 'static', 'core', 'config'].includes(req.body?.scope) ? req.body.scope : 'all') as UpdateManifest['scope'];
      const previous = listSavedManifests(1)[0] || null;
      const manifest = buildSignedWorkspaceManifest({ version, description, scope, compareAgainst: previous });
      saveManifestRecord(manifest);
      return res.json({ success: true, manifest: summarizeManifest(manifest), filesCount: manifest.counts.total });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'สร้าง Manifest ไม่สำเร็จ' });
    }
  });

  router.post('/manifest/verify', requireSmartUpdateAuth, async (req: Request, res: Response) => {
    try {
      const releaseId = String(req.body?.releaseId || '').trim();
      const target = releaseId ? getSavedManifestById(releaseId) : listSavedManifests(1)[0];
      if (!target) {
        return res.status(404).json({ success: false, error: 'ไม่พบ Manifest ที่ต้องการตรวจสอบ' });
      }
      const report = validateUpdateManifest(target, Boolean(req.body?.verifyDisk !== false));
      return res.json({ success: true, releaseId: target.release_id, report });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'ตรวจสอบ Manifest ไม่สำเร็จ' });
    }
  });

  // Policy
  router.post('/policy', requireSmartUpdateAuth, smartUpdateRateLimit(20, 60_000), (req: Request, res: Response) => {
    const patch: Record<string, any> = {};
    if (typeof req.body?.autoCheckEnabled === 'boolean') patch.autoCheckEnabled = req.body.autoCheckEnabled;
    if (typeof req.body?.autoApplyStatic === 'boolean') patch.autoApplyStatic = req.body.autoApplyStatic;
    if (req.body?.checkIntervalMinutes !== undefined) patch.checkIntervalMinutes = Number(req.body.checkIntervalMinutes);
    if (typeof req.body?.maintenanceMode === 'boolean') patch.maintenanceMode = req.body.maintenanceMode;
    if (typeof req.body?.maintenanceMessage === 'string') patch.maintenanceMessage = req.body.maintenanceMessage.slice(0, 300);
    const updated = saveUpdatePolicy(patch);
    return res.json({ success: true, policy: updated });
  });

  // Backups
  router.post('/backups/create', requireSmartUpdateAuth, smartUpdateRateLimit(10, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const note = String(req.body?.note || `สำรองด้วยตนเองโดย ${actor}`).slice(0, 200);
    const backup = await createPreUpdateSnapshotBackup('manual', undefined, note);
    return res.json({ success: true, backup });
  });

  router.post('/backups/restore', requireSmartUpdateAuth, smartUpdateRateLimit(5, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const backupId = String(req.body?.backupId || '').trim();
    const result = await restorePreUpdateBackup(backupId, actor);
    return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
  });

  router.get('/backups/download/:backupId', requireSmartUpdateAuth, (req: Request, res: Response) => {
    const backupId = String(req.params.backupId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const list = listPreUpdateBackups(50);
    const target = list.find((b) => b.backupId === backupId);
    if (!target) return res.status(404).json({ success: false, error: 'ไม่พบไฟล์สำรอง' });
    const full = resolveConfinedPath(BACKUPS_DIR, path.basename(target.fileName));
    if (!fs.existsSync(full)) return res.status(404).json({ success: false, error: 'ไม่พบไฟล์สำรองบนดิสก์' });
    return res.download(full, path.basename(target.fileName));
  });

  // Migrations
  router.get('/migrations', requireSmartUpdateAuth, async (_req: Request, res: Response) => {
    return res.json({ success: true, ...(await getMigrationsOverview(ctx)) });
  });

  router.post('/migrations/run', requireSmartUpdateAuth, smartUpdateRateLimit(5, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const result = await runPendingMigrations(ctx, actor);
    return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
  });

  router.post('/migrations/rollback', requireSmartUpdateAuth, smartUpdateRateLimit(5, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const result = await rollbackMigration(ctx, req.body?.migrationId, actor);
    return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
  });

  // Workspace File Browser & Editor
  router.get('/files/tree', requireSmartUpdateAuth, (_req: Request, res: Response) => {
    return res.json({ success: true, files: listEditableWorkspaceFiles(350) });
  });

  router.get('/files/read', requireSmartUpdateAuth, (req: Request, res: Response) => {
    const relPath = String(req.query.path || '');
    const result = readWorkspaceTextFile(relPath);
    return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
  });

  router.post('/files/diff', requireSmartUpdateAuth, (req: Request, res: Response) => {
    try {
      const relPath = String(req.body?.path || '');
      const content = String(req.body?.content ?? '');
      return res.json({ success: true, diff: diffWorkspaceTextFile(relPath, content) });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || 'ไม่สามารถเปรียบเทียบไฟล์ได้' });
    }
  });

  router.post('/files/save', requireSmartUpdateAuth, smartUpdateRateLimit(20, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const result = await saveWorkspaceFileSafely({
      relPath: String(req.body?.path || ''),
      content: String(req.body?.content ?? ''),
      actor,
      note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 200) : undefined,
    });
    return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
  });

  // Upload Archive Package (.tar.gz / .tgz)
  router.post('/upload', requireSmartUpdateAuth, smartUpdateRateLimit(10, 60_000), uploadArchive.single('package'), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    if (!req.file) return res.status(400).json({ success: false, error: 'กรุณาเลือกไฟล์แพ็กเกจ .tar.gz หรือ .tgz' });
    const result = await stageUploadedArchive({
      fileName: req.file.originalname,
      buffer: req.file.buffer,
      actor,
    });
    return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
  });

  router.post('/upload/commit', requireSmartUpdateAuth, smartUpdateRateLimit(5, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const result = await commitStagedArchive({
      stagingId: String(req.body?.stagingId || ''),
      actor,
    });
    return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
  });

  // GitHub Updater Routes
  router.get('/github/status', requireSmartUpdateAuth, async (_req: Request, res: Response) => {
    await hydrateGithubStateFromMysqlIfNeeded();
    return res.json({ success: true, github: getGithubPublicStatus() });
  });

  router.post('/github/repos', requireSmartUpdateAuth, smartUpdateRateLimit(15, 60_000), async (req: Request, res: Response) => {
    try {
      await hydrateGithubStateFromMysqlIfNeeded();
      const overrideToken = typeof req.body?.token === 'string' && !req.body.token.includes('••••') ? req.body.token : undefined;
      const result = await listAccessibleGithubRepositories(overrideToken);
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        ok: false,
        message: err?.message || 'ไม่สามารถดึงรายการ Repository จาก GitHub ได้',
      });
    }
  });

  router.post('/github/connect', requireSmartUpdateAuth, smartUpdateRateLimit(10, 60_000), async (req: Request, res: Response) => {
    try {
      const actor = (req as any).smartUpdateActor || 'admin';
      const result = await configureAndTestGithubRepo({
        repo: String(req.body?.repo || ''),
        branch: req.body?.branch,
        sourceMode: req.body?.sourceMode,
        releaseTag: req.body?.releaseTag,
        subPath: req.body?.subPath,
        token: typeof req.body?.token === 'string' ? req.body.token : undefined,
        clearToken: Boolean(req.body?.clearToken),
        includeCore: Boolean(req.body?.includeCore),
        actor,
      });
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        ok: false,
        message: err?.message || 'ไม่สามารถเชื่อมต่อ GitHub ได้',
      });
    }
  });

  router.get('/github/commits', requireSmartUpdateAuth, smartUpdateRateLimit(30, 60_000), async (req: Request, res: Response) => {
    try {
      await hydrateGithubStateFromMysqlIfNeeded();
      const branch = typeof req.query.branch === 'string' ? req.query.branch : undefined;
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const limit = rawLimit && Number.isFinite(rawLimit) ? rawLimit : 20;
      const result = await listGithubCommits({ branch, limit });
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        ok: false,
        branch: typeof req.query.branch === 'string' ? req.query.branch : '',
        commits: [],
        message: err?.message || 'ไม่สามารถดึงรายการ Commit จาก GitHub ได้',
      });
    }
  });

  router.post('/github/check', requireSmartUpdateAuth, smartUpdateRateLimit(20, 60_000), async (req: Request, res: Response) => {
    try {
      await hydrateGithubStateFromMysqlIfNeeded();
      const actor = (req as any).smartUpdateActor || 'admin';
      const result = await checkGithubRemoteUpdates(actor);
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        ok: false,
        message: err?.message || 'ตรวจสอบอัปเดตจาก GitHub ไม่สำเร็จ',
      });
    }
  });

  router.post('/github/stage', requireSmartUpdateAuth, smartUpdateRateLimit(10, 60_000), async (req: Request, res: Response) => {
    try {
      await hydrateGithubStateFromMysqlIfNeeded();
      const actor = (req as any).smartUpdateActor || 'admin';
      const targetRef = typeof req.body?.ref === 'string' ? req.body.ref : typeof req.body?.commitSha === 'string' ? req.body.commitSha : undefined;
      const result = await stageGithubRepositoryPreview(actor, targetRef);
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        ok: false,
        message: err?.message || 'วิเคราะห์ความต่างจาก GitHub ไม่สำเร็จ',
      });
    }
  });

  router.get('/github/stage/latest', requireSmartUpdateAuth, (_req: Request, res: Response) => {
    return res.json({ success: true, preview: getLatestGithubStagedPreview() });
  });

  router.get('/github/diff-file', requireSmartUpdateAuth, (req: Request, res: Response) => {
    try {
      const stagingId = String(req.query.stagingId || '');
      const relPath = String(req.query.path || '');
      const diff = getGithubStagedFileDiff(stagingId, relPath);
      return res.json({ success: true, diff });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || 'ไม่สามารถแสดงความแตกต่างได้' });
    }
  });

  router.post('/github/sync', requireSmartUpdateAuth, smartUpdateRateLimit(5, 60_000), async (req: Request, res: Response) => {
    try {
      await hydrateGithubStateFromMysqlIfNeeded();
      const actor = (req as any).smartUpdateActor || 'admin';
      const targetRef = typeof req.body?.ref === 'string' ? req.body.ref : typeof req.body?.commitSha === 'string' ? req.body.commitSha : undefined;
      const result = await syncAndDeployFromGithub({
        stagingId: typeof req.body?.stagingId === 'string' ? req.body.stagingId : undefined,
        targetRef,
        includeCore: Boolean(req.body?.includeCore),
        includeFrontendBuild: req.body?.includeFrontendBuild !== false,
        autoBuild: typeof req.body?.autoBuild === 'boolean' ? req.body.autoBuild : undefined,
        autoReload: typeof req.body?.autoReload === 'boolean' ? req.body.autoReload : undefined,
        selectedPaths: Array.isArray(req.body?.selectedPaths) ? req.body.selectedPaths : undefined,
        actor,
      });
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        ok: false,
        message: err?.message || 'ซิงค์และอัปเดตจาก GitHub ไม่สำเร็จ',
      });
    }
  });

  router.post('/build', requireSmartUpdateAuth, smartUpdateRateLimit(5, 60_000), async (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const lock = acquireUpdateLock('project-build', actor);
    if (!lock.ok) {
      return res.status(409).json({ success: false, ok: false, message: lock.message || 'ระบบถูก lock อยู่' });
    }
    const jobId = `build-${Date.now().toString(36)}`;
    setProgressOwner(jobId);
    updateProgress(
      {
        active: true,
        jobId,
        mode: 'full',
        operation: 'system',
        stage: 'verifying',
        percent: 25,
        title: 'Build ระบบ (Frontend & Backend)',
        subtitle: 'กำลังรัน npm run build...',
        resultHeadline: null,
        resultDetail: null,
        message: 'กำลัง Build โปรเจกต์ (vite build && esbuild server.ts)...',
        steps: [
          { id: 'build', title: '1. Build ไฟล์ dist/', subtitle: 'vite build & esbuild server.ts', status: 'running', detail: 'กำลังดำเนินการ...' },
          { id: 'verify', title: '2. ตรวจสอบไฟล์ผลลัพธ์', subtitle: 'ตรวจสอบ dist/index.html และ dist/server.cjs', status: 'pending', detail: null },
        ],
        startedAt: new Date().toISOString(),
        finishedAt: null,
        error: null,
      },
      jobId
    );
    try {
      const result = await runProjectBuild({ actor, parentJobId: jobId });
      updateProgress(
        {
          active: false,
          stage: result.ok ? 'completed' : 'failed',
          percent: 100,
          healthCheckStatus: result.ok ? 'passed' : 'failed',
          subtitle: result.ok ? 'Build และตรวจสอบไฟล์สำเร็จ' : 'เกิดข้อผิดพลาดระหว่าง Build',
          resultHeadline: result.ok ? 'Build ระบบสำเร็จ' : 'Build ระบบไม่สำเร็จ',
          resultDetail: result.ok ? result.outputSummary : (result.errorDetail || result.outputSummary).slice(0, 420),
          error: result.ok ? null : (result.errorDetail || result.outputSummary).slice(0, 600),
          message: result.outputSummary,
          steps: [
            { id: 'build', title: '1. Build ไฟล์ dist/', subtitle: 'vite build & esbuild server.ts', status: result.ok ? 'completed' : 'failed', detail: result.outputSummary },
            { id: 'verify', title: '2. ตรวจสอบไฟล์ผลลัพธ์', subtitle: 'ตรวจสอบ dist/index.html และ dist/server.cjs', status: result.ok ? 'completed' : 'pending', detail: result.ok ? `dist/index.html: ${result.distIndexExists ? 'OK' : 'MISSING'} · dist/server.cjs: ${result.distServerExists ? 'OK' : 'MISSING'}` : null },
          ],
          finishedAt: new Date().toISOString(),
        },
        jobId
      );
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, ...result });
    } catch (err: any) {
      const msg = err?.message || 'ไม่สามารถ Build ระบบได้';
      return res.status(500).json({ success: false, ok: false, message: msg });
    } finally {
      setProgressOwner(null);
      releaseUpdateLock(lock.lockId);
    }
  });

  router.post('/reload', requireSmartUpdateAuth, smartUpdateRateLimit(6, 60_000), async (req: Request, res: Response) => {
    try {
      const actor = (req as any).smartUpdateActor || 'admin';
      const forceRestart = Boolean(req.body?.forceRestart);

      if (!forceRestart && typeof ctx.hotReloadRouter === 'function') {
        const hotRes = await ctx.hotReloadRouter();
        if (hotRes.ok) {
          return res.json({
            success: true,
            ok: true,
            mode: 'hot-reload',
            bundleFile: hotRes.bundleFile,
            message: hotRes.message || 'Hot-Reload ระบบอัปเดตสำเร็จทันที โดยไม่ต้องรีสตาร์ท Node.js Server',
          });
        }
        const fallback = triggerPassengerReload(actor);
        return res.status(fallback.ok ? 200 : 400).json({
          success: fallback.ok,
          ok: fallback.ok,
          mode: 'passenger-restart',
          hotReloadError: hotRes.message,
          ...fallback,
          message: fallback.ok
            ? `Hot-Reload ไม่สำเร็จ (${hotRes.message}) — สลับไปสั่งรีโหลดเบื้องหลังผ่าน tmp/restart.txt แทนแล้ว`
            : `${hotRes.message} · ${fallback.message}`,
        });
      }

      const result = triggerPassengerReload(actor);
      return res.status(result.ok ? 200 : 400).json({
        success: result.ok,
        ok: result.ok,
        mode: 'passenger-restart',
        ...result,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, ok: false, message: err?.message || 'ไม่สามารถ Hot-Reload ระบบได้' });
    }
  });

  router.post('/disconnect', requireSmartUpdateAuth, smartUpdateRateLimit(10, 60_000), (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const status = disconnectGithubRepo(req.body?.clearToken !== false, actor);
    return res.json({ success: true, status });
  });

  router.post('/github/disconnect', requireSmartUpdateAuth, smartUpdateRateLimit(10, 60_000), (req: Request, res: Response) => {
    const actor = (req as any).smartUpdateActor || 'admin';
    const status = disconnectGithubRepo(req.body?.clearToken !== false, actor);
    return res.json({ success: true, status });
  });

  return router;
}
