import fs from 'fs';
import path from 'path';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  releaseUpdateLock,
} from './backupAndLock';
import {
  APP_ROOT,
  computeBufferSha256,
  formatBangkokDateTime,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
} from './security';
import type { DbMigrationDefinition, DbMigrationHistoryItem, SmartUpdateContext } from './types';

const MIGRATIONS_STATE_FILE = path.join(SMART_UPDATES_ROOT, 'state', 'db_migrations.json');

const EDMS_MIGRATIONS: DbMigrationDefinition[] = [
  {
    id: '20261219_00_smart_update_baseline',
    version: '2.6.1',
    name: 'Smart Update Metadata Table',
    description: 'สร้างตาราง schema_migrations สำหรับติดตามเวอร์ชัน Migration อย่างปลอดภัย (Expand-only, ไม่ลบข้อมูลเดิม)',
    backwardCompatible: true,
    destructive: false,
    rollbackPlan: 'คงข้อมูลไว้ทั้งหมด และบันทึกสถานะย้อนกลับในประวัติเท่านั้น',
  },
  {
    id: '20261219_01_enterprise_integrity_and_indexes',
    version: '2.6.1',
    name: 'Enterprise Integrity & Lookup Indexes (001)',
    description: 'ปรับตาราง infographics เป็น InnoDB/utf8mb4, สร้างตาราง runtime ที่ขาด และเพิ่ม Index 11 จุดเพื่อลดภาระการค้นหา',
    sqlFile: 'migrations/001_enterprise_integrity_and_indexes.sql',
    rollbackSqlFile: 'migrations/001_rollback.sql',
    backwardCompatible: true,
    destructive: false,
    rollbackPlan: 'รัน migrations/001_rollback.sql เพื่อลบเฉพาะ Index ใหม่ 11 ตัวโดยไม่กระทบข้อมูลในตาราง',
  },
  {
    id: '20261219_02_smart_update_mysql_tables',
    version: '3.3.0',
    name: 'Smart Update Engine MySQL Tables (002)',
    description: 'สร้างตาราง smart_update_config, smart_update_logs, smart_update_manifests และ smart_update_backups บน MySQL',
    sqlFile: 'migrations/002_smart_update_tables.sql',
    rollbackSqlFile: 'migrations/002_rollback.sql',
    backwardCompatible: true,
    destructive: false,
    rollbackPlan: 'รัน migrations/002_rollback.sql เพื่อลบเฉพาะ Index เสริม โดยคงข้อมูลประวัติและตั้งค่าทั้งหมดไว้',
  },
];

function ensureStateDir(): void {
  const dir = path.dirname(MIGRATIONS_STATE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readMigrationHistory(): DbMigrationHistoryItem[] {
  ensureStateDir();
  try {
    if (fs.existsSync(MIGRATIONS_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MIGRATIONS_STATE_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore corrupt history
  }
  return [];
}

function saveMigrationHistory(items: DbMigrationHistoryItem[]): void {
  ensureStateDir();
  const tmp = `${MIGRATIONS_STATE_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2), 'utf8');
  fs.renameSync(tmp, MIGRATIONS_STATE_FILE);
}

function splitSqlStatements(sql: string): string[] {
  const stripped = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return stripped
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^(USE\s+)/i.test(s));
}

export async function getMigrationsOverview(ctx: SmartUpdateContext): Promise<{
  items: Array<DbMigrationDefinition & { status: 'applied' | 'pending' | 'rolled_back'; appliedAt: string | null; fileExists: boolean }>;
  history: DbMigrationHistoryItem[];
  pendingCount: number;
  appliedCount: number;
  mysqlConnected: boolean;
}> {
  const history = readMigrationHistory();
  const appliedSet = new Set<string>();
  const appliedAtMap = new Map<string, string>();

  for (const h of history) {
    if (h.status === 'applied') {
      appliedSet.add(h.id);
      appliedAtMap.set(h.id, h.appliedAt);
    }
  }

  const pool = ctx.getDbPool();
  if (ctx.isMysqlOnline() && pool) {
    try {
      const [rows]: any = await pool.query('SELECT * FROM schema_migrations');
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const ver = String(r.version || '');
          const ts = String(r.appliedAt || r.applied_at || '');
          if (ver === '001' || ver === '20261219_01_enterprise_integrity_and_indexes') {
            appliedSet.add('20261219_01_enterprise_integrity_and_indexes');
            appliedAtMap.set('20261219_01_enterprise_integrity_and_indexes', ts);
          } else if (ver === '002' || ver === '20261219_02_smart_update_mysql_tables') {
            appliedSet.add('20261219_02_smart_update_mysql_tables');
            appliedAtMap.set('20261219_02_smart_update_mysql_tables', ts);
          } else if (ver === '000' || ver === '20261219_00_smart_update_baseline') {
            appliedSet.add('20261219_00_smart_update_baseline');
            appliedAtMap.set('20261219_00_smart_update_baseline', ts);
          }
        }
      }
      // Also detect if smart_update_config & smart_update_logs already exist in MySQL
      const [suTables]: any = await pool.query("SHOW TABLES LIKE 'smart_update_config'");
      if (Array.isArray(suTables) && suTables.length > 0 && !appliedSet.has('20261219_02_smart_update_mysql_tables')) {
        appliedSet.add('20261219_02_smart_update_mysql_tables');
        appliedAtMap.set('20261219_02_smart_update_mysql_tables', formatBangkokDateTime());
      }
    } catch {
      // schema_migrations table may not exist yet
    }
  }

  const items = EDMS_MIGRATIONS.map((m) => {
    const fileExists = m.sqlFile ? fs.existsSync(resolveConfinedPath(APP_ROOT, m.sqlFile)) : true;
    const isApplied = appliedSet.has(m.id);
    const rolledBack = !isApplied && history.some((h) => h.id === m.id && h.status === 'rolled_back');
    return {
      ...m,
      status: (isApplied ? 'applied' : rolledBack ? 'rolled_back' : 'pending') as 'applied' | 'pending' | 'rolled_back',
      appliedAt: appliedAtMap.get(m.id) || null,
      fileExists,
    };
  });

  return {
    items,
    history,
    pendingCount: items.filter((i) => i.status !== 'applied').length,
    appliedCount: items.filter((i) => i.status === 'applied').length,
    mysqlConnected: ctx.isMysqlOnline(),
  };
}

export async function runPendingMigrations(
  ctx: SmartUpdateContext,
  actor: string
): Promise<{ ok: boolean; applied: string[]; message: string }> {
  const lock = acquireUpdateLock('db-migration', actor);
  if (!lock.ok) {
    return { ok: false, applied: [], message: lock.message || 'ระบบถูก lock อยู่' };
  }

  const applied: string[] = [];
  try {
    await createPreUpdateSnapshotBackup('pre-migration', ['migrations/001_enterprise_integrity_and_indexes.sql', 'migrations/001_rollback.sql'], `ก่อนรัน Migration โดย ${actor}`);
    const overview = await getMigrationsOverview(ctx);
    const pending = overview.items.filter((i) => i.status !== 'applied');
    if (pending.length === 0) {
      return { ok: true, applied: [], message: 'ฐานข้อมูลเป็นเวอร์ชันล่าสุดแล้ว ไม่มี Migration ค้างดำเนินการ' };
    }

    const history = readMigrationHistory();
    const pool = ctx.getDbPool();

    for (const mig of pending) {
      let detail = 'บันทึกสถานะในระบบแล้ว (โหมด Local/ตรวจสอบโครงสร้าง)';
      let checksum = computeBufferSha256(mig.id);

      if (mig.id === '20261219_00_smart_update_baseline') {
        if (ctx.isMysqlOnline() && pool) {
          await pool.query(
            "CREATE TABLE IF NOT EXISTS `schema_migrations` (`version` VARCHAR(64) PRIMARY KEY, `description` VARCHAR(255) NOT NULL DEFAULT '', `appliedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
          );
          await pool.query(
            "INSERT INTO schema_migrations (version, description) VALUES ('000', 'Smart Update baseline migration tracker') ON DUPLICATE KEY UPDATE description = VALUES(description)"
          );
          detail = 'ตรวจสอบและสร้างตาราง schema_migrations บน MySQL สำเร็จ';
        }
      } else if (mig.sqlFile) {
        const absSql = resolveConfinedPath(APP_ROOT, mig.sqlFile);
        const sqlContent = fs.readFileSync(absSql, 'utf8');
        checksum = computeBufferSha256(sqlContent);
        if (ctx.isMysqlOnline() && pool) {
          const stmts = splitSqlStatements(sqlContent);
          let executed = 0;
          let skippedWarnings = 0;
          for (const stmt of stmts) {
            try {
              await pool.query(stmt);
              executed++;
            } catch (err: any) {
              // Tolerate idempotent duplicate index/column notices safely
              const msg = String(err?.message || '');
              if (/already exists|Duplicate key name|Duplicate entry/i.test(msg)) {
                skippedWarnings++;
              } else {
                throw err;
              }
            }
          }
          detail = `รันคำสั่ง SQL สำเร็จ ${executed} รายการ${skippedWarnings > 0 ? ` (ข้ามรายการที่มีอยู่แล้ว ${skippedWarnings} รายการ)` : ''}`;
        } else {
          detail = 'MySQL ออฟไลน์ — บันทึก checksum พร้อมรันเมื่อเชื่อมต่อฐานข้อมูลจริง';
        }
      }

      history.unshift({
        id: mig.id,
        version: mig.version,
        name: mig.name,
        status: 'applied',
        appliedAt: formatBangkokDateTime(),
        rolledBackAt: null,
        checksum,
        detail,
      });
      applied.push(mig.id);
    }

    saveMigrationHistory(history);
    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'MIGRATIONS_APPLIED',
      actor,
      detail: `ดำเนินการ Migration สำเร็จ ${applied.length} รายการ: ${applied.join(', ')}`,
    });

    return {
      ok: true,
      applied,
      message: `ดำเนินการ Migration สำเร็จ ${applied.length} รายการ`,
    };
  } catch (err: any) {
    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'MIGRATION_FAILED',
      actor,
      detail: err?.message || 'เกิดข้อผิดพลาดระหว่างรัน Migration',
    });
    return { ok: false, applied, message: `ไม่สามารถดำเนินการ Migration ได้: ${err?.message || 'unknown error'}` };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

export async function rollbackMigration(
  ctx: SmartUpdateContext,
  migrationId: string | undefined,
  actor: string
): Promise<{ ok: boolean; message: string }> {
  const lock = acquireUpdateLock('db-migration-rollback', actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'ระบบถูก lock อยู่' };
  }

  try {
    const history = readMigrationHistory();
    const targetDef = migrationId
      ? EDMS_MIGRATIONS.find((m) => m.id === migrationId)
      : [...EDMS_MIGRATIONS].reverse().find((m) => history.some((h) => h.id === m.id && h.status === 'applied'));

    if (!targetDef) {
      return { ok: false, message: 'ไม่พบ Migration ที่ต้องการย้อนกลับ' };
    }

    const pool = ctx.getDbPool();
    let detail = 'ย้อนกลับสถานะในประวัติอย่างปลอดภัย (ไม่ลบข้อมูลผู้ใช้)';

    if (targetDef.rollbackSqlFile && ctx.isMysqlOnline() && pool) {
      const absSql = resolveConfinedPath(APP_ROOT, targetDef.rollbackSqlFile);
      const sqlContent = fs.readFileSync(absSql, 'utf8');
      const stmts = splitSqlStatements(sqlContent);
      let executed = 0;
      for (const stmt of stmts) {
        try {
          await pool.query(stmt);
          executed++;
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (/check that column\/key exists|Can't DROP|Unknown/i.test(msg)) {
            continue;
          }
          throw err;
        }
      }
      detail = `รัน rollback script สำเร็จ ${executed} คำสั่ง (คงตารางและข้อมูลเดิมไว้ทั้งหมด)`;
    }

    const nowStr = formatBangkokDateTime();
    const nextHistory = history.map((h) =>
      h.id === targetDef.id && h.status === 'applied'
        ? { ...h, status: 'rolled_back' as const, rolledBackAt: nowStr, detail }
        : h
    );
    saveMigrationHistory(nextHistory);

    appendUpdateLog({
      category: 'deployment',
      level: 'warn',
      action: 'MIGRATION_ROLLED_BACK',
      actor,
      detail: `ย้อนกลับ Migration ${targetDef.id}: ${detail}`,
    });

    return { ok: true, message: `ย้อนกลับ ${targetDef.name} เรียบร้อยแล้ว` };
  } catch (err: any) {
    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'MIGRATION_ROLLBACK_FAILED',
      actor,
      detail: err?.message || 'เกิดข้อผิดพลาดขณะย้อนกลับ Migration',
    });
    return { ok: false, message: `ย้อนกลับ Migration ไม่สำเร็จ: ${err?.message || 'unknown error'}` };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}
