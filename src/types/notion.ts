export type BlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulleted_list'
  | 'numbered_list'
  | 'todo'
  | 'toggle'
  | 'quote'
  | 'callout'
  | 'code'
  | 'divider'
  | 'image'
  | 'database';

export interface NotionBlock {
  id: string;
  type: BlockType;
  content: string;
  checked?: boolean;
  collapsed?: boolean;
  toggleBody?: string;
  language?: string;
  icon?: string;
  imageUrl?: string;
  indent?: number;
  databaseId?: string;
  order: string;
  hlc: string;
  deleted?: boolean;
}

export type DatabasePropertyType =
  | 'title'
  | 'status'
  | 'select'
  | 'multi_select'
  | 'date'
  | 'checkbox'
  | 'number'
  | 'url'
  | 'person';

export interface DatabaseProperty {
  id: string;
  name: string;
  type: DatabasePropertyType;
  options?: string[];
  width?: number;
}

export type DatabaseViewType = 'table' | 'board' | 'list' | 'gallery';

export type PropertyValue = string | number | boolean | string[];

export interface DatabaseRow {
  id: string;
  pageId?: string;
  properties: Record<string, PropertyValue>;
  cover?: string;
  order: string;
  hlc: string;
  deleted?: boolean;
}

export interface NotionDatabase {
  id: string;
  title: string;
  icon: string;
  description?: string;
  defaultView: DatabaseViewType;
  groupByPropertyId: string;
  properties: DatabaseProperty[];
  rows: Record<string, DatabaseRow>;
  hlc: string;
}

export interface PageStyle {
  font: 'sans' | 'serif' | 'mono';
  smallText: boolean;
  fullWidth: boolean;
}

export interface NotionPage {
  id: string;
  title: string;
  icon: string;
  cover?: string | null;
  parentId: string | null;
  pageType: 'page' | 'database';
  isFavorite: boolean;
  isTrashed: boolean;
  trashedAt?: number | null;
  mcpExposed: boolean;
  tags: string[];
  style: PageStyle;
  blocks: Record<string, NotionBlock>;
  database?: NotionDatabase;
  order: string;
  createdAt: number;
  updatedAt: number;
  hlc: string;
}

export interface WorkspaceState {
  workspaceId: string;
  workspaceName: string;
  pages: Record<string, NotionPage>;
  lastHlc: string;
  lastServerSeq: number;
}

export interface EncryptedEnvelope {
  id: string;
  opId?: string;
  entityType: 'page';
  entityId: string;
  hlc: string;
  deviceId: string;
  keyVersion: number;
  iv: string;
  ciphertext: string;
  deleted: boolean;
}

export interface VaultMetadata {
  workspaceId: string;
  salt: string;
  keyFingerprint: string;
  keyVersion: number;
  hasPassphrase: boolean;
  verifierIv?: string | null;
  verifierCipher?: string | null;
}

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'pending' | 'error';

export type OAuthProviderType = 'codex' | 'chatgpt' | 'claude' | 'custom';

export interface OAuthClientRecord {
  id: string;
  name: string;
  providerType: OAuthProviderType;
  clientId: string;
  redirectUris: string[];
  scopes: string[];
  allowedPageIds: string[];
  enabled: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  activeTokenCount: number;
}

export interface CustomRouteRecord {
  id: string;
  name: string;
  slug: string;
  method: 'GET' | 'POST';
  actionType: 'query_pages' | 'get_page_markdown' | 'append_page' | 'query_database' | 'create_db_row';
  targetPageId: string | null;
  webhookUrl: string | null;
  requireAuth: boolean;
  enabled: boolean;
  hitCount: number;
  lastHitAt: string | null;
  createdAt: string;
}

export interface ApiAuditEntry {
  id: string;
  provider: string;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  summary: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Real-Time WebSocket Presence
// ---------------------------------------------------------------------------
export interface CollaboratorPresence {
  clientId: string;
  deviceId: string;
  displayName: string;
  color: string;
  pageId: string;
  focusedBlockId: string | null;
  lastSeen: number;
}

// ---------------------------------------------------------------------------
// Privacy-First AI & Custom Routing
// ---------------------------------------------------------------------------
export type AiTaskType = 'generate' | 'summarize' | 'rephrase' | 'grammar' | 'handoff_triage';
export type AiProviderId = 'auto' | 'codex' | 'chatgpt' | 'claude' | 'custom' | 'gemini';

export interface AiProviderStatus {
  id: Exclude<AiProviderId, 'auto'>;
  label: string;
  configured: boolean;
  envVar: string;
  defaultModel: string;
}

export interface AiRouteRuleRecord {
  id: string;
  taskType: AiTaskType;
  provider: AiProviderId;
  model: string;
  customBaseUrl: string | null;
  anonymizeByDefault: boolean;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// SWE Multi-Agent Communication & Handoff Board
// ---------------------------------------------------------------------------
export type AgentThreadKind = 'handoff' | 'blocker' | 'friction' | 'issue' | 'note';
export type AgentThreadPriority = 'critical' | 'high' | 'medium' | 'low';
export type AgentThreadStatus = 'open' | 'claimed' | 'blocked' | 'resolved';
export type AgentMessageType = 'handoff' | 'blocker' | 'friction' | 'patch_diff' | 'resolution' | 'comment';
export type AgentProviderRole = 'codex' | 'chatgpt' | 'claude' | 'custom' | 'human';

export interface AgentChannelRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  threadCount: number;
  openBlockers: number;
  createdAt: string;
}

export interface AgentArtifact {
  kind: 'file' | 'command' | 'diff' | 'error';
  label: string;
  content?: string;
}

export interface AgentMessageRecord {
  id: string;
  threadId: string;
  senderAgent: string;
  senderProvider: AgentProviderRole;
  messageType: AgentMessageType;
  bodyMarkdown: string;
  artifacts: AgentArtifact[];
  createdAt: string;
}

export interface AgentThreadRecord {
  id: string;
  channelId: string;
  channelSlug?: string;
  channelName?: string;
  title: string;
  kind: AgentThreadKind;
  priority: AgentThreadPriority;
  status: AgentThreadStatus;
  fromAgent: string;
  toAgent: string;
  claimedBy: string | null;
  linkedPageId: string | null;
  gitBranch: string | null;
  filePaths: string[];
  reproSteps: string | null;
  acceptanceCriteria: string | null;
  summary: string | null;
  awaitingActor: string;
  verdict: 'PENDING' | 'VERIFIED' | 'WITHDRAWN' | 'SUPERSEDED';
  isProtected: boolean;
  isStandingChannel: boolean;
  supersededByThreadId: string | null;
  lastCommitSha: string | null;
  githubItemId: string | null;
  githubIssueUrl: string | null;
  linkedGithubItem?: {
    id: string;
    repoFullName: string;
    kind: 'issue' | 'pull_request';
    number: number;
    title: string;
    state: string;
    checksStatus: string;
    reviewState: string;
    externalUrl: string | null;
  } | null;
  archivedAt: string | null;
  clerkFlags: ClerkRowFlag[];
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  messages?: AgentMessageRecord[];
}

// ---------------------------------------------------------------------------
// Agent Operations Telemetry & D3 Analytics
// ---------------------------------------------------------------------------
export type AgentMetricsWindow = 'all' | '24h' | '7d' | '30d';

export interface AgentPerformanceStat {
  agent: string;
  provider: AgentProviderRole;
  handoffsReceived: number;
  handoffsSent: number;
  totalHandled: number;
  resolved: number;
  claimed: number;
  open: number;
  blocked: number;
  successRatePct: number;
  medianResponseMs: number | null;
  messageCount: number;
}

export interface LatencyDataPoint {
  id: string;
  timestamp: string;
  label: string;
  source: 'handoff' | 'api';
  agent: string;
  targetAgent: string | null;
  channelName: string | null;
  latencyMs: number;
  statusCode?: number;
  threadId?: string;
}

export interface ChannelHealthStat {
  channelId: string;
  channelSlug: string;
  channelName: string;
  total: number;
  resolved: number;
  claimed: number;
  open: number;
  blocked: number;
  successRatePct: number;
}

export interface HandoffRouteStat {
  fromAgent: string;
  toAgent: string;
  total: number;
  resolved: number;
  blocked: number;
  active: number;
  successRatePct: number;
  medianResponseMs: number | null;
}

export interface AgentOperationsSummary {
  totalThreads: number;
  resolvedThreads: number;
  claimedThreads: number;
  openThreads: number;
  blockedThreads: number;
  handoffSuccessRatePct: number;
  activeResolutionRatePct: number;
  totalMessages: number;
  medianResponseMs: number | null;
  p95ResponseMs: number | null;
  avgApiLatencyMs: number | null;
  apiCallCount: number;
}

export interface AgentOperationsMetrics {
  generatedAt: string;
  window: AgentMetricsWindow;
  channelId: string;
  summary: AgentOperationsSummary;
  agents: AgentPerformanceStat[];
  latencySeries: LatencyDataPoint[];
  channels: ChannelHealthStat[];
  routes: HandoffRouteStat[];
}

// ---------------------------------------------------------------------------
// GitHub OAuth, Sync Connectors, Actions Workflows, PRs/Issues & Encrypted Secrets
// ---------------------------------------------------------------------------
export interface GitHubConnectionStatus {
  configured: boolean;
  connected: boolean;
  callbackUrl: string;
  account: {
    githubUserId: string;
    login: string;
    name: string;
    avatarUrl: string;
    scopes: string[];
    connectedAt: string;
  } | null;
}

export interface GitHubRemoteRepo {
  id: number;
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  private: boolean;
  description: string;
  htmlUrl: string;
  updatedAt: string;
}

export type ConnectorSyncDirection = 'bidirectional' | 'github_to_folio' | 'folio_to_github';

export interface GitHubRepoConnectorRecord {
  id: string;
  owner: string;
  repo: string;
  branch: string;
  direction: ConnectorSyncDirection;
  targetPageId: string | null;
  targetChannelSlug: string;
  syncIssues: boolean;
  syncPullRequests: boolean;
  syncMarkdownDocs: boolean;
  docsPath: string;
  webhookHint: string;
  lastSyncedAt: string | null;
  lastSyncStatus: string;
  lastSyncSummary: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SecretScope = 'workspace' | 'database' | 'environment';

export interface WorkspaceSecretRecord {
  id: string;
  scope: SecretScope;
  scopeId: string;
  name: string;
  description: string;
  maskedHint: string;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStepResult {
  id: string;
  name: string;
  uses: string;
  status: 'success' | 'failure' | 'skipped';
  durationMs: number;
  logs: string[];
}

export interface FolioWorkflowRunRecord {
  id: string;
  workflowId: string;
  workflowName?: string;
  triggerEvent: string;
  actor: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: 'success' | 'failure' | 'skipped';
  durationMs: number;
  steps: WorkflowStepResult[];
  summary: string;
  startedAt: string;
  completedAt: string | null;
}

export interface FolioWorkflowRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  triggerEvents: string[];
  yamlSource: string;
  enabled: boolean;
  connectorId: string | null;
  createdAt: string;
  updatedAt: string;
  latestRun: FolioWorkflowRunRecord | null;
  runCount: number;
}

export interface TrackedReviewComment {
  id: string;
  author: string;
  body: string;
  filePath?: string;
  line?: number;
  createdAt: string;
}

export interface GitHubTrackedItemRecord {
  id: string;
  connectorId: string | null;
  repoFullName: string;
  kind: 'issue' | 'pull_request';
  number: number;
  title: string;
  bodyMarkdown: string;
  state: 'open' | 'closed' | 'merged' | 'draft';
  author: string;
  labels: string[];
  milestone: string | null;
  headBranch: string | null;
  baseBranch: string | null;
  checksStatus: 'passing' | 'failing' | 'pending';
  reviewState: 'pending' | 'approved' | 'changes_requested';
  diffText: string | null;
  reviewComments: TrackedReviewComment[];
  externalUrl: string | null;
  linkedThreadId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FolioReleaseRecord {
  id: string;
  tagName: string;
  title: string;
  bodyMarkdown: string;
  targetBranch: string;
  commitSha: string;
  isPrerelease: boolean;
  connectorId: string | null;
  externalUrl: string | null;
  publishedAt: string;
}

// ---------------------------------------------------------------------------
// Remote Database Routing, Board Clerk, Scriptable Triggers & Security
// ---------------------------------------------------------------------------
export type StorageBackendMode = 'local_sqlite' | 'google_drive' | 'remote_server' | 's3_compatible';

export interface StorageBackendConfigRecord {
  id: string;
  mode: StorageBackendMode;
  displayName: string;
  remoteUrl: string | null;
  driveFileId: string | null;
  driveFileName: string;
  driveFolderName: string;
  bucketName: string | null;
  region: string | null;
  hasCredentials: boolean;
  autoSyncMinutes: number;
  encryptSnapshots: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastSyncSummary: string;
  lastChecksum: string | null;
  updatedAt: string;
}

export interface ClerkRowFlag {
  code:
    | 'UNCLEAR_NEXT_ACTOR'
    | 'NEEDS_SUCCESSOR_THREAD'
    | 'DUPLICATE_SYNC_ID'
    | 'CONFLICTING_STATE'
    | 'OVER_ACTIVE_CAP'
    | 'HEAVY_OWNER_PAGE';
  message: string;
  flaggedAt: string;
  evidence: string;
}

export interface ClerkPolicyRecord {
  id: string;
  enabled: boolean;
  activeCap: number;
  maxDetailsChars: number;
  retirementWaitHours: number;
  editCooldownMinutes: number;
  maxCommentsBeforeRotation: number;
  maxArchivesPerRun: number;
  ownerPageStateMaxChars: number;
  ownerPageBodyMaxChars: number;
  queueMaxChars: number;
  requireApprovalForRetirement: boolean;
  protectedPatterns: string[];
  isRunning: boolean;
  updatedAt: string;
}

export interface ClerkRetirementCandidate {
  threadId: string;
  title: string;
  ownerAgent: string;
  verdict: string;
  awaitingActor: string;
  ageHours: number;
  supersededByThreadId: string | null;
  lastCommitSha: string | null;
  reason: string;
  eligibleNow: boolean;
  blockedBy: string | null;
}

export interface ClerkHeavyPageStat {
  pageId: string;
  title: string;
  charCount: number;
  overBodyLimit: boolean;
}

export interface ClerkRunReport {
  generatedAt: string;
  mode: 'dry_run' | 'execute' | 'approve_batch';
  visibleRowsBefore: number;
  activeRowsBefore: number;
  activeRowsAfter: number;
  standingRows: number;
  supersededRows: number;
  overCapBy: number;
  detailsTrimmed: Array<{ threadId: string; title: string; beforeChars: number; afterChars: number; archiveId?: string }>;
  titleNormalized: Array<{ threadId: string; before: string; after: string }>;
  retiredThreads: Array<{ threadId: string; title: string; archiveId?: string }>;
  pendingRetirementBatch: ClerkRetirementCandidate[];
  flaggedItems: Array<{ threadId: string; title: string; flag: ClerkRowFlag }>;
  skippedCooldownIds: string[];
  heaviestPages: ClerkHeavyPageStat[];
  duplicateTitles: string[];
  summaryLine: string;
}

export interface ClerkRunLogRecord {
  id: string;
  mode: 'dry_run' | 'execute' | 'approve_batch';
  triggeredBy: string;
  status: string;
  visibleRowsBefore: number;
  activeRowsBefore: number;
  activeRowsAfter: number;
  detailsTrimmedCount: number;
  retiredCount: number;
  pendingRetirementCount: number;
  flaggedCount: number;
  summaryLine: string;
  report: ClerkRunReport;
  createdAt: string;
}

export interface ClerkArchiveEntryRecord {
  id: string;
  sourceType: string;
  sourceId: string;
  sourceTitle: string;
  ownerAgent: string;
  contentHash: string;
  verbatimText: string;
  charLength: number;
  verifiedMatch: boolean;
  createdAt: string;
}

export type TriggerEventType =
  | 'thread.created'
  | 'thread.updated'
  | 'thread.blocked'
  | 'thread.resolved'
  | 'thread.message_posted'
  | 'github.pr_merged'
  | 'github.issue_linked'
  | 'github.push'
  | 'page.updated'
  | 'clerk.run_completed';

export interface TriggerCondition {
  field: string;
  operator: 'eq' | 'neq' | 'contains' | 'gt' | 'lt' | 'in';
  value: string | number | string[];
}

export interface TriggerActionSpec {
  type:
    | 'update_thread_fields'
    | 'post_system_comment'
    | 'add_clerk_flag'
    | 'run_board_clerk'
    | 'dispatch_workflow'
    | 'notify_webhook';
  params: Record<string, string | number | boolean>;
}

export interface AutomationTriggerRuleRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  eventType: TriggerEventType;
  conditions: TriggerCondition[];
  actions: TriggerActionSpec[];
  enabled: boolean;
  runCount: number;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationTriggerExecutionRecord {
  id: string;
  ruleId: string;
  ruleName?: string;
  eventType: string;
  matched: boolean;
  status: 'success' | 'skipped' | 'error';
  summary: string;
  durationMs: number;
  createdAt: string;
}

export interface EnterpriseSecurityStatus {
  adminLockEnabled: boolean;
  adminPasscodeConfigured: boolean;
  adminPasscodeSource: 'env' | 'claimed' | 'none';
  sessionAuthenticated: boolean;
  enforceOriginCheck: boolean;
  rateLimitPerMinute: number;
  securityHeadersActive: string[];
  activeOAuthClients: number;
  encryptedSecretsCount: number;
  recentBlockedRequests: number;
}



