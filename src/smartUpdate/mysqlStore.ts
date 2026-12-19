import fs from 'fs';
import path from 'path';
import { KEYS_DIR, resolveConfinedPath, SMART_UPDATES_ROOT } from './security';
import type {
  GitHubRepoConfig,
  SmartBackupInfo,
  SmartUpdateContext,
  UpdateLogItem,
  UpdateManifest,
  UpdatePolicyConfig,
} from './types';

let activeCtx: SmartUpdateContext | null = null;
let schemaReady = false;
let schemaInitPromise: Promise<boolean> | null = null;

const POLICY_FILE = path.join(SMART_UPDATES_ROOT, 'config', 'update-policy.json');
const GITHUB_CONFIG_FILE = path.join(SMART_UPDATES_ROOT, 'config', 'github-repo.json');
const GITHUB_TOKEN_ENC_FILE = path.join(KEYS_DIR, 'github-token.enc.json');
const LOGS_FILE = path.join(SMART_UPDATES_ROOT, 'logs', 'smart_update_logs.json');
const BACKUP_INDEX_FILE = path.join(SMART_UPDATES_ROOT, 'backups', 'backups_index.json');
const MANIFESTS_DIR = path.join(SMART_UPDATES_ROOT, 'manifests');

export function registerMysqlStoreContext(ctx: SmartUpdateContext): void {
  activeCtx = ctx;
}

function getLivePool(): any | null {
  if (!activeCtx || !activeCtx.isMysqlOnline()) return null;
  return activeCtx.getDbPool();
}

function writeJsonSafe(filePath: string, data: unknown, mode?: number): void {
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), mode ? { mode } : 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
  }
}

export async function ensureSmartUpdateMysqlSchema(poolArg?: any): Promise<boolean> {
  const pool = poolArg || getLivePool();
  if (!pool) return false;
  if (schemaReady) return true;
  if (schemaInitPromise) return schemaInitPromise;

  schemaInitPromise = (async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS smart_update_config (
          config_key VARCHAR(64) PRIMARY KEY,
          config_json LONGTEXT NOT NULL,
          updated_by VARCHAR(100) DEFAULT 'system',
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // Self-heal smart_update_config columns if pre-existing table lacked config_key
      try {
        const [existingCols]: any = await pool.query("SHOW COLUMNS FROM smart_update_config");
        if (Array.isArray(existingCols) && existingCols.length > 0) {
          const colNames = existingCols.map((c: any) => c.Field);
          if (!colNames.includes('config_key')) {
            const [cntRows]: any = await pool.query("SELECT COUNT(*) as cnt FROM smart_update_config").catch(() => [[{ cnt: 0 }]]);
            const rowCount = Number(cntRows?.[0]?.cnt || 0);
            if (rowCount === 0) {
              await pool.query("DROP TABLE smart_update_config");
              await pool.query(`
                CREATE TABLE smart_update_config (
                  config_key VARCHAR(64) PRIMARY KEY,
                  config_json LONGTEXT NOT NULL,
                  updated_by VARCHAR(100) DEFAULT 'system',
                  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
              `);
            } else {
              if (colNames.includes('configKey')) {
                await pool.query("ALTER TABLE smart_update_config CHANGE COLUMN configKey config_key VARCHAR(64) NOT NULL");
              } else if (colNames.includes('key')) {
                await pool.query("ALTER TABLE smart_update_config CHANGE COLUMN `key` config_key VARCHAR(64) NOT NULL");
              } else {
                await pool.query("ALTER TABLE smart_update_config ADD COLUMN config_key VARCHAR(64) NOT NULL");
              }
              try {
                await pool.query("ALTER TABLE smart_update_config ADD UNIQUE KEY unique_su_cfg_key (config_key)");
              } catch {}
            }
          }
          if (!colNames.includes('config_json')) {
            if (colNames.includes('configJson')) {
              await pool.query("ALTER TABLE smart_update_config CHANGE COLUMN configJson config_json LONGTEXT NOT NULL");
            } else if (colNames.includes('value')) {
              await pool.query("ALTER TABLE smart_update_config CHANGE COLUMN value config_json LONGTEXT NOT NULL");
            } else {
              await pool.query("ALTER TABLE smart_update_config ADD COLUMN config_json LONGTEXT NOT NULL");
            }
          }
          if (!colNames.includes('updated_by')) {
            await pool.query("ALTER TABLE smart_update_config ADD COLUMN updated_by VARCHAR(100) DEFAULT 'system'");
          }
          if (!colNames.includes('updated_at')) {
            await pool.query("ALTER TABLE smart_update_config ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP");
          }
        }
      } catch (colErr: any) {
        console.warn('Note verifying smart_update_config schema:', colErr?.message || colErr);
      }

      await pool.query(`
        CREATE TABLE IF NOT EXISTS smart_update_logs (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          category VARCHAR(32) NOT NULL DEFAULT 'update',
          level VARCHAR(16) NOT NULL DEFAULT 'info',
          action VARCHAR(100) NOT NULL,
          actor VARCHAR(100) NOT NULL DEFAULT 'system',
          release_id VARCHAR(120) NULL,
          version VARCHAR(64) NULL,
          detail TEXT NOT NULL,
          meta_json LONGTEXT NULL,
          created_at_text VARCHAR(64) NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_su_logs_cat_created (category, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // Self-heal smart_update_logs columns if needed
      try {
        const [logCols]: any = await pool.query("SHOW COLUMNS FROM smart_update_logs");
        if (Array.isArray(logCols) && logCols.length > 0) {
          const lColNames = logCols.map((c: any) => c.Field);
          if (!lColNames.includes('created_at_text')) {
            await pool.query("ALTER TABLE smart_update_logs ADD COLUMN created_at_text VARCHAR(64) NOT NULL DEFAULT ''");
          }
          if (!lColNames.includes('meta_json')) {
            await pool.query("ALTER TABLE smart_update_logs ADD COLUMN meta_json LONGTEXT NULL");
          }
        }
      } catch {}

      await pool.query(`
        CREATE TABLE IF NOT EXISTS smart_update_manifests (
          release_id VARCHAR(120) PRIMARY KEY,
          version VARCHAR(64) NOT NULL,
          scope VARCHAR(32) NOT NULL DEFAULT 'all',
          description TEXT NULL,
          files_count INT NOT NULL DEFAULT 0,
          signature VARCHAR(255) NULL,
          manifest_json LONGTEXT NOT NULL,
          created_at_text VARCHAR(64) NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_su_manifests_created (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS smart_update_backups (
          backup_id VARCHAR(120) PRIMARY KEY,
          file_name VARCHAR(255) NOT NULL,
          scope_tag VARCHAR(64) NOT NULL,
          size_bytes BIGINT NOT NULL DEFAULT 0,
          files_count INT NOT NULL DEFAULT 0,
          sha256 VARCHAR(128) NOT NULL DEFAULT '',
          note TEXT NULL,
          created_at_text VARCHAR(64) NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_su_backups_created (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version VARCHAR(64) PRIMARY KEY,
          description VARCHAR(255),
          appliedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      try {
        await pool.query(
          `INSERT IGNORE INTO role_permissions (role, permission_key, is_allowed)
           VALUES ('admin', 'manage_smart_updates', 1),
                  ('moderator', 'manage_smart_updates', 0),
                  ('user', 'manage_smart_updates', 0)`
        );
      } catch {
        // role_permissions may not exist yet before setupDatabase() creates it
      }

      schemaReady = true;
      return true;
    } catch (err: any) {
      console.warn('⚠️ [SmartUpdate] MySQL schema ensure skipped:', err?.message || err);
      return false;
    } finally {
      schemaInitPromise = null;
    }
  })();

  return schemaInitPromise;
}

export async function mysqlSaveConfig(key: string, value: unknown, actor = 'system'): Promise<boolean> {
  const pool = getLivePool();
  if (!pool) return false;
  try {
    await ensureSmartUpdateMysqlSchema(pool);
    await pool.query(
      `INSERT INTO smart_update_config (config_key, config_json, updated_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE config_json = VALUES(config_json), updated_by = VALUES(updated_by)`,
      [key, JSON.stringify(value), actor]
    );
    return true;
  } catch (err: any) {
    console.warn(`⚠️ [SmartUpdate] MySQL save config (${key}) warning:`, err?.message || err);
    return false;
  }
}

export async function mysqlGetConfig<T = any>(key: string): Promise<T | null> {
  const pool = getLivePool();
  if (!pool) return null;
  try {
    await ensureSmartUpdateMysqlSchema(pool);
    const [rows]: any = await pool.query(
      'SELECT config_json FROM smart_update_config WHERE config_key = ? LIMIT 1',
      [key]
    );
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return JSON.parse(String(rows[0].config_json)) as T;
  } catch {
    return null;
  }
}

export async function mysqlDeleteConfig(key: string): Promise<void> {
  const pool = getLivePool();
  if (!pool) return;
  try {
    await ensureSmartUpdateMysqlSchema(pool);
    await pool.query('DELETE FROM smart_update_config WHERE config_key = ?', [key]);
  } catch {
    // non-fatal
  }
}

export async function mysqlInsertLog(item: UpdateLogItem): Promise<void> {
  const pool = getLivePool();
  if (!pool) return;
  try {
    await ensureSmartUpdateMysqlSchema(pool);
    await pool.query(
      `INSERT INTO smart_update_logs (category, level, action, actor, release_id, version, detail, meta_json, created_at_text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.category,
        item.level,
        item.action,
        item.actor,
        item.releaseId || null,
        item.version || null,
        item.detail,
        null,
        item.createdAt,
      ]
    );
  } catch {
    // non-fatal
  }
}

export async function mysqlFetchLogs(category?: UpdateLogItem['category'], limit = 100): Promise<UpdateLogItem[] | null> {
  const pool = getLivePool();
  if (!pool) return null;
  try {
    await ensureSmartUpdateMysqlSchema(pool);
    const safeLimit = Math.max(1, Math.min(400, Number(limit) || 100));
    const [rows]: any = category
      ? await pool.query(
          'SELECT id, category, level, action, actor, release_id, version, detail, created_at_text FROM smart_update_logs WHERE category = ? ORDER BY id DESC LIMIT ?',
          [category, safeLimit]
        )
      : await pool.query(
          'SELECT id, category, level, action, actor, release_id, version, detail, created_at_text FROM smart_update_logs ORDER BY id DESC LIMIT ?',
          [safeLimit]
        );
    if (!Array.isArray(rows)) return null;
    return rows.map((r: any) => ({
      id: Number(r.id),
      category: r.category,
      level: r.level,
      action: r.action,
      actor: r.actor,
      releaseId: r.release_id || undefined,
      version: r.version || undefined,
      detail: String(r.detail || ''),
      createdAt: String(r.created_at_text || ''),
    }));
  } catch {
    return null;
  }
}

export async function mysqlUpsertManifest(manifest: UpdateManifest): Promise<void> {
  const pool = getLivePool();
  if (!pool) return;
  try {
    await ensureSmartUpdateMysqlSchema(pool);
    await pool.query(
      `INSERT INTO smart_update_manifests (release_id, version, scope, description, files_count, signature, manifest_json, created_at_text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         version = VALUES(version),
         scope = VALUES(scope),
         description = VALUES(description),
         files_count = VALUES(files_count),
         signature = VALUES(signature),
         manifest_json = VALUES(manifest_json),
         created_at_text = VALUES(created_at_text)`,
      [
        manifest.release_id,
        manifest.version,
        manifest.scope,
        manifest.description || '',
        manifest.counts?.total || manifest.files?.length || 0,
        manifest.signature || null,
        JSON.stringify(manifest),
        manifest.created_at,
      ]
    );
  } catch {
    // non-fatal
  }
}

export async function mysqlUpsertBackup(info: SmartBackupInfo): Promise<void> {
  const pool = getLivePool();
  if (!pool) return;
  try {
    await ensureSmartUpdateMysqlSchema(pool);
    await pool.query(
      `INSERT INTO smart_update_backups (backup_id, file_name, scope_tag, size_bytes, files_count, sha256, note, created_at_text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         size_bytes = VALUES(size_bytes),
         files_count = VALUES(files_count),
         sha256 = VALUES(sha256),
         note = VALUES(note)`,
      [
        info.backupId,
        info.fileName,
        info.scopeTag,
        info.sizeBytes,
        info.filesCount,
        info.sha256,
        info.note || null,
        info.createdAt,
      ]
    );
  } catch {
    // non-fatal
  }
}

export async function initSmartUpdateMysqlStore(ctx: SmartUpdateContext): Promise<boolean> {
  registerMysqlStoreContext(ctx);
  const pool = ctx.getDbPool();
  if (!ctx.isMysqlOnline() || !pool) return false;

  schemaReady = false;
  const ok = await ensureSmartUpdateMysqlSchema(pool);
  if (!ok) return false;

  try {
    // 1. Bidirectional sync for config entries (policy, github_repo, github_token_enc)
    const [cfgRows]: any = await pool.query('SELECT config_key, config_json FROM smart_update_config');
    const remoteMap = new Map<string, any>();
    if (Array.isArray(cfgRows)) {
      for (const r of cfgRows) {
        try {
          remoteMap.set(String(r.config_key), JSON.parse(String(r.config_json)));
        } catch {
          // ignore corrupt JSON row
        }
      }
    }

    if (remoteMap.has('policy') && !fs.existsSync(POLICY_FILE)) {
      writeJsonSafe(POLICY_FILE, remoteMap.get('policy') as UpdatePolicyConfig);
    } else if (!remoteMap.has('policy') && fs.existsSync(POLICY_FILE)) {
      await mysqlSaveConfig('policy', JSON.parse(fs.readFileSync(POLICY_FILE, 'utf8')), 'sync-bootstrap');
    }

    if (remoteMap.has('github_repo') && !fs.existsSync(GITHUB_CONFIG_FILE)) {
      writeJsonSafe(GITHUB_CONFIG_FILE, remoteMap.get('github_repo') as GitHubRepoConfig);
    } else if (!remoteMap.has('github_repo') && fs.existsSync(GITHUB_CONFIG_FILE)) {
      await mysqlSaveConfig('github_repo', JSON.parse(fs.readFileSync(GITHUB_CONFIG_FILE, 'utf8')), 'sync-bootstrap');
    }

    if (remoteMap.has('github_token_enc') && !fs.existsSync(GITHUB_TOKEN_ENC_FILE)) {
      writeJsonSafe(GITHUB_TOKEN_ENC_FILE, remoteMap.get('github_token_enc'), 0o600);
    } else if (!remoteMap.has('github_token_enc') && fs.existsSync(GITHUB_TOKEN_ENC_FILE)) {
      await mysqlSaveConfig('github_token_enc', JSON.parse(fs.readFileSync(GITHUB_TOKEN_ENC_FILE, 'utf8')), 'sync-bootstrap');
    }

    // 2. Sync manifests if MySQL has records missing locally (or vice versa)
    const [manifestRows]: any = await pool.query('SELECT release_id, manifest_json FROM smart_update_manifests ORDER BY created_at DESC LIMIT 30');
    if (Array.isArray(manifestRows) && manifestRows.length > 0) {
      if (!fs.existsSync(MANIFESTS_DIR)) fs.mkdirSync(MANIFESTS_DIR, { recursive: true });
      for (const row of manifestRows) {
        try {
          const safeId = String(row.release_id || '').replace(/[^a-zA-Z0-9._-]/g, '_');
          if (!safeId) continue;
          const localFile = resolveConfinedPath(MANIFESTS_DIR, `${safeId}.json`);
          if (!fs.existsSync(localFile)) {
            writeJsonSafe(localFile, JSON.parse(String(row.manifest_json)));
          }
        } catch {
          // ignore invalid entry
        }
      }
    } else if (fs.existsSync(MANIFESTS_DIR)) {
      for (const f of fs.readdirSync(MANIFESTS_DIR).filter((n) => n.endsWith('.json')).slice(0, 20)) {
        try {
          const m = JSON.parse(fs.readFileSync(path.join(MANIFESTS_DIR, f), 'utf8')) as UpdateManifest;
          if (m?.release_id) await mysqlUpsertManifest(m);
        } catch {
          // ignore
        }
      }
    }

    // 3. Seed logs to MySQL if empty
    const [logCountRows]: any = await pool.query('SELECT COUNT(*) AS cnt FROM smart_update_logs');
    const logCount = Number(logCountRows?.[0]?.cnt || 0);
    if (logCount === 0 && fs.existsSync(LOGS_FILE)) {
      try {
        const localLogs = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8')) as UpdateLogItem[];
        if (Array.isArray(localLogs)) {
          for (const item of [...localLogs].reverse().slice(0, 100)) {
            await mysqlInsertLog(item);
          }
        }
      } catch {
        // ignore
      }
    }

    // 4. Seed backups index to MySQL if empty
    const [bkpCountRows]: any = await pool.query('SELECT COUNT(*) AS cnt FROM smart_update_backups');
    if (Number(bkpCountRows?.[0]?.cnt || 0) === 0 && fs.existsSync(BACKUP_INDEX_FILE)) {
      try {
        const localBackups = JSON.parse(fs.readFileSync(BACKUP_INDEX_FILE, 'utf8')) as SmartBackupInfo[];
        if (Array.isArray(localBackups)) {
          for (const b of localBackups.slice(0, 40)) {
            if (b?.backupId) await mysqlUpsertBackup(b);
          }
        }
      } catch {
        // ignore
      }
    }
  } catch (err: any) {
    console.warn('⚠️ [SmartUpdate] MySQL sync bootstrap warning:', err?.message || err);
  }

  return true;
}

export async function getMysqlStorageStats(ctx: SmartUpdateContext): Promise<{
  connected: boolean;
  databaseName: string | null;
  tablesReady: boolean;
  counts: {
    config: number;
    logs: number;
    manifests: number;
    backups: number;
    migrations: number;
  };
}> {
  const pool = ctx.getDbPool();
  const databaseName = ctx.getDbName ? ctx.getDbName() : null;
  if (!ctx.isMysqlOnline() || !pool) {
    return {
      connected: false,
      databaseName,
      tablesReady: false,
      counts: { config: 0, logs: 0, manifests: 0, backups: 0, migrations: 0 },
    };
  }

  try {
    const ready = await ensureSmartUpdateMysqlSchema(pool);
    const [[c1], [c2], [c3], [c4], [c5]]: any = await Promise.all([
      pool.query('SELECT COUNT(*) AS cnt FROM smart_update_config'),
      pool.query('SELECT COUNT(*) AS cnt FROM smart_update_logs'),
      pool.query('SELECT COUNT(*) AS cnt FROM smart_update_manifests'),
      pool.query('SELECT COUNT(*) AS cnt FROM smart_update_backups'),
      pool.query('SELECT COUNT(*) AS cnt FROM schema_migrations'),
    ]);
    return {
      connected: true,
      databaseName,
      tablesReady: ready,
      counts: {
        config: Number(c1?.[0]?.cnt || 0),
        logs: Number(c2?.[0]?.cnt || 0),
        manifests: Number(c3?.[0]?.cnt || 0),
        backups: Number(c4?.[0]?.cnt || 0),
        migrations: Number(c5?.[0]?.cnt || 0),
      },
    };
  } catch {
    return {
      connected: true,
      databaseName,
      tablesReady: false,
      counts: { config: 0, logs: 0, manifests: 0, backups: 0, migrations: 0 },
    };
  }
}
