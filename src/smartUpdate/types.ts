export type UpdateFileAction = 'add' | 'modify' | 'delete' | 'unchanged';

export type UpdateFileCategory =
  | 'A_STATIC_NO_BUILD'
  | 'B_PARTIAL_BUILD'
  | 'C_RUNTIME_PLUGIN'
  | 'D_CORE_WORKER'
  | 'E_CONFIG_RELOAD'
  | 'F_PROTECTED';

export interface ManifestFileEntry {
  path: string;
  sha256: string;
  size: number;
  action: UpdateFileAction;
  category: UpdateFileCategory;
  target: 'frontend' | 'static' | 'plugin' | 'core' | 'config' | 'migration';
}

export interface UpdateManifest {
  version: string;
  release_id: string;
  created_at: string;
  description?: string;
  scope: 'all' | 'frontend' | 'static' | 'core' | 'config';
  frontend: {
    version: string;
    strategy: 'incremental' | 'vite-rebuild' | 'none';
  };
  backend: {
    version: string;
    strategy: 'runtime-reload' | 'server-restart' | 'none';
  };
  compatibility?: {
    minNodeVersion?: string;
    appName?: string;
  };
  files: ManifestFileEntry[];
  counts: {
    total: number;
    add: number;
    modify: number;
    delete: number;
    unchanged: number;
  };
  rollback: boolean;
  signature?: string;
  signatureAlgorithm?: 'hmac-sha256';
  signedAt?: string;
}

export interface SmartBackupInfo {
  backupId: string;
  fileName: string;
  scopeTag: string;
  createdAt: string;
  sizeBytes: number;
  filesCount: number;
  sha256: string;
  note?: string;
}

export interface UpdateProgressStep {
  id: string;
  title: string;
  subtitle: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  detail?: string | null;
}

export interface UpdateProgressState {
  active: boolean;
  jobId: string | null;
  mode: 'frontend' | 'core' | 'full' | 'rollback' | 'migration' | 'github' | 'workspace' | 'upload' | null;
  operation: 'github-check' | 'github-diff' | 'github-sync' | 'manifest' | 'backup' | 'restore' | 'migration' | 'system' | null;
  stage: 'idle' | 'locking' | 'backup' | 'downloading' | 'verifying' | 'deploying' | 'health_check' | 'completed' | 'failed' | 'rolled_back';
  percent: number;
  downloadProgress: number;
  verificationProgress: number;
  deploymentProgress: number;
  healthCheckStatus: 'pending' | 'passed' | 'failed';
  title?: string | null;
  subtitle?: string | null;
  resultHeadline?: string | null;
  resultDetail?: string | null;
  repoName?: string | null;
  commitSha?: string | null;
  steps?: UpdateProgressStep[];
  message: string;
  stepDetail?: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export interface UpdateLogItem {
  id: number;
  category: 'update' | 'deployment' | 'error' | 'security';
  level: 'info' | 'success' | 'warn' | 'error';
  action: string;
  actor: string;
  releaseId?: string | null;
  version?: string | null;
  detail: string;
  createdAt: string;
}

export interface UpdatePolicyConfig {
  autoCheckEnabled: boolean;
  autoApplyStatic: boolean;
  checkIntervalMinutes: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  lastCheckedAt: string | null;
  latestAvailableVersion: string | null;
  latestAvailableReleaseId: string | null;
  manifestFeedUrl: string;
}

export interface UpdateLockState {
  locked: boolean;
  lockId: string | null;
  operation: string | null;
  lockedBy: string | null;
  lockedAt: string | null;
  expiresAt: string | null;
}

export interface DbMigrationDefinition {
  id: string;
  version: string;
  name: string;
  description: string;
  sqlFile?: string;
  rollbackSqlFile?: string;
  backwardCompatible: boolean;
  destructive: boolean;
  rollbackPlan: string;
}

export interface DbMigrationHistoryItem {
  id: string;
  version: string;
  name: string;
  status: 'applied' | 'rolled_back' | 'failed';
  appliedAt: string;
  rolledBackAt: string | null;
  checksum: string;
  detail: string;
}

export type GitHubSourceMode = 'branch' | 'release';

export interface GitHubRepoConfig {
  enabled: boolean;
  repo: string;
  owner: string;
  name: string;
  branch: string;
  sourceMode: GitHubSourceMode;
  releaseTag: string;
  subPath: string;
  includeCore: boolean;
  autoDeployOnCheck: boolean;
  lastCheckedAt: string | null;
  lastRemoteCommitSha: string | null;
  lastRemoteCommitMessage: string | null;
  lastRemoteCommitDate: string | null;
  lastRemoteAuthor: string | null;
  lastRemoteReleaseTag: string | null;
  lastSyncedCommitSha: string | null;
  lastSyncedReleaseTag: string | null;
  lastSyncedAt: string | null;
  lastRepoVisibility: 'public' | 'private' | 'unknown';
  lastError: string | null;
}

export interface GitHubPublicStatus extends GitHubRepoConfig {
  hasToken: boolean;
  tokenSource: 'saved' | 'env' | 'none';
  tokenMasked: string | null;
  hasPendingUpdate: boolean;
}

export interface GitHubAccessibleRepoItem {
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
  visibility: 'public' | 'private';
  defaultBranch: string;
  description: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface GitHubAccessibleReposResult {
  ok: boolean;
  account: {
    login: string;
    name: string;
    avatarUrl: string | null;
  } | null;
  accessScope: 'all_or_selected' | 'public_only' | 'empty';
  tokenSource: 'input' | 'saved' | 'env';
  totalCount: number;
  privateCount: number;
  publicCount: number;
  repos: GitHubAccessibleRepoItem[];
  message: string;
}

export interface GitHubDiffPreviewItem {
  path: string;
  category: UpdateFileCategory;
  size: number;
  sha256: string;
  localSize?: number | null;
  localSha256?: string | null;
  action: 'add' | 'modify';
}

export interface GitHubStagedPreview {
  stagingId: string;
  createdAt: string;
  repo: string;
  ref: string;
  commitSha: string;
  commitMessage: string;
  commitAuthor: string;
  commitDate: string;
  releaseTag: string | null;
  totalScannedFiles: number;
  unchangedCount: number;
  items: GitHubDiffPreviewItem[];
  blockedItems: Array<{ path: string; reason: string }>;
  counts: {
    total: number;
    staticNoBuild: number;
    frontendBuild: number;
    plugin: number;
    core: number;
    config: number;
    blocked: number;
  };
}

export interface GitHubCommitItem {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  authorAvatarUrl: string | null;
  date: string;
  htmlUrl: string;
  isSynced: boolean;
  isLatest: boolean;
}

export interface GitHubCommitListResult {
  ok: boolean;
  branch: string;
  commits: GitHubCommitItem[];
  message: string;
}

export interface DiffLineItem {
  type: 'context' | 'add' | 'del' | 'hunk';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface FileDiffResult {
  path: string;
  action: UpdateFileAction;
  isBinary: boolean;
  truncated: boolean;
  notice?: string;
  oldSize: number;
  newSize: number;
  oldSha256: string | null;
  newSha256: string | null;
  stats: {
    added: number;
    removed: number;
    oldLines: number;
    newLines: number;
  };
  lines: DiffLineItem[];
}

export interface WorkspaceFileEntry {
  path: string;
  name: string;
  size: number;
  mtime: string;
  category: UpdateFileCategory;
  editable: boolean;
  protected: boolean;
}

export interface StagedArchiveItem {
  path: string;
  category: UpdateFileCategory;
  size: number;
  sha256: string;
  action: 'add' | 'modify' | 'unchanged';
  blocked?: boolean;
  reason?: string;
}

export interface StagedArchivePreview {
  stagingId: string;
  fileName: string;
  createdAt: string;
  totalFiles: number;
  items: StagedArchiveItem[];
  counts: {
    add: number;
    modify: number;
    unchanged: number;
    blocked: number;
  };
}

export interface SmartUpdateContext {
  appRoot: string;
  getCurrentVersion: () => Promise<string>;
  getDbPool: () => any | null;
  isMysqlOnline: () => boolean;
  getDbName?: () => string | null;
  verifyAuthToken: (token: string) => Record<string, any> | null;
  resolveSessionUser?: (claims: Record<string, any>) => Promise<Record<string, any> | null>;
  hasPermission: (role: string, permissionKey: string) => Promise<boolean>;
  appendChangelog?: (entry: { version: string; title: string; description: string; changes: string[]; author: string }) => Promise<void>;
  hotReloadRouter?: () => Promise<{ ok: boolean; bundleFile?: string; message: string }>;
}
