export type BlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'toggle_h1'
  | 'toggle_h2'
  | 'toggle_h3'
  | 'bulleted_list'
  | 'numbered_list'
  | 'todo'
  | 'toggle'
  | 'quote'
  | 'callout'
  | 'code'
  | 'equation'
  | 'simple_table'
  | 'bookmark'
  | 'embed'
  | 'divider'
  | 'image'
  | 'database'
  | 'button'
  | 'synced_block'
  | 'columns'
  | 'sketch'
  | 'linked_database'
  | 'proposal_estimate'
  | 'flowchart';

export type BlockColor = 'default' | 'gray' | 'amber' | 'blue' | 'green' | 'rose';

export type TextAlignment = 'left' | 'center' | 'right';

export interface BlockColumnItem {
  id: string;
  title?: string;
  content: string;
  widthPct?: number;
}

export interface SimpleTableData {
  rows: string[][];
  hasColumnHeader?: boolean;
  hasRowHeader?: boolean;
}

export interface BookmarkEmbedMeta {
  url: string;
  title?: string;
  description?: string;
  caption?: string;
  mediaKind?: 'bookmark' | 'embed' | 'video' | 'audio' | 'pdf' | 'file';
}

export interface CanvasInkPoint {
  x: number;
  y: number;
}

export interface CanvasInkStroke {
  id: string;
  points: CanvasInkPoint[];
  color: string;
  width: number;
  hlc: string;
  deleted?: boolean;
}

export type RollupAggregationType =
  | 'count'
  | 'sum'
  | 'avg'
  | 'min'
  | 'max'
  | 'percent_checked'
  | 'list_titles';

export type ButtonConditionOperator =
  | 'always'
  | 'equals'
  | 'not_equals'
  | 'greater_than'
  | 'less_than'
  | 'is_checked'
  | 'is_unchecked';

export interface ButtonAutomationCondition {
  operator: ButtonConditionOperator;
  propId?: string;
  value?: string | number | boolean;
}

export type ButtonAutomationAction =
  | {
      kind: 'set_row_property';
      propId: string;
      value: string | number | boolean;
    }
  | {
      kind: 'append_block_to_page';
      targetPageId?: string | 'daily_today' | 'self';
      blockType?: 'paragraph' | 'todo' | 'callout' | 'bulleted_list';
      template: string;
    }
  | {
      kind: 'add_database_row';
      targetDatabasePageId?: string;
      initialTitle: string;
      statusValue?: string;
    }
  | {
      kind: 'add_page_tag';
      tag: string;
    };

export interface ButtonAutomationSpec {
  label: string;
  style?: 'primary' | 'neutral' | 'emerald' | 'amber';
  condition?: ButtonAutomationCondition;
  actions: ButtonAutomationAction[];
  elseActions?: ButtonAutomationAction[];
}

export type ObjectTypeId =
  | 'page'
  | 'daily_note'
  | 'person'
  | 'meeting'
  | 'project'
  | 'decision'
  | 'research'
  | 'skill';

export interface ScopedShareConfig {
  scopeMode: 'full_page' | 'database_view_only' | 'blocks_only';
  allowedPropertyIds?: string[];
  statusFilter?: string;
  searchQuery?: string;
  includeTags?: boolean;
}

export type CanvasNodeStyle = 'card' | 'pill' | 'sticky' | 'frame';

export interface SpatialBox {
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex?: number;
  color?: BlockColor;
  nodeStyle?: CanvasNodeStyle;
  collapsedBranch?: boolean;
}

export interface CanvasEdge {
  id: string;
  fromId: string;
  toId: string;
  label?: string;
  routing?: 'curved' | 'orthogonal';
  kind?: 'manual' | 'mindmap';
}

export interface CanvasViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export interface AuthUserProfile {
  id: string;
  email: string;
  displayName: string;
  role: 'owner' | 'member';
  avatarColor: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface LinkedDatabaseViewConfig {
  sourceDatabasePageId: string;
  viewType: DatabaseViewType;
  filterPropId?: string;
  filterValue?: string;
  sortPropId?: string;
  sortDir?: 'asc' | 'desc';
  titleOverride?: string;
  savedViews?: DatabaseSavedView[];
  activeViewId?: string;
  hiddenPropertyIds?: string[];
  schemaLocked?: boolean;
}

export interface NotionBlock {
  id: string;
  type: BlockType;
  content: string;
  parentBlockId?: string | null;
  columnId?: string;
  checked?: boolean;
  collapsed?: boolean;
  toggleBody?: string;
  language?: string;
  icon?: string;
  imageUrl?: string;
  tableData?: SimpleTableData;
  embedMeta?: BookmarkEmbedMeta;
  indent?: number;
  bgColor?: BlockColor;
  textAlign?: TextAlignment;
  columns?: BlockColumnItem[];
  syncGroupId?: string;
  buttonConfig?: ButtonAutomationSpec;
  sketchStrokes?: CanvasInkStroke[];
  sketchHeight?: number;
  databaseId?: string;
  linkedDbConfig?: LinkedDatabaseViewConfig;
  proposalConfig?: ProposalEstimateBlockConfig;
  flowchartConfig?: FlowchartBlockConfig;
  canvas?: SpatialBox;
  order: string;
  hlc: string;
  deleted?: boolean;
}

export type ProposalCurrencyCode = 'USD' | 'EUR' | 'GBP' | 'CAD' | 'AUD';

export interface ProposalLineItemSpec {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  optional: boolean;
  selectedByDefault: boolean;
}

export interface ProposalSignatureReceipt {
  signerName: string;
  signerEmail: string;
  signedAtIso: string;
  acceptedTotal: number;
  selectedAddOnIds: string[];
  clientNote?: string;
}

export interface ProposalEstimateBlockConfig {
  title: string;
  clientName: string;
  clientOrganization?: string;
  currency: ProposalCurrencyCode;
  validUntilDate: string;
  scopeSummary: string;
  lineItems: ProposalLineItemSpec[];
  discountPercent: number;
  taxPercent: number;
  linkedProjectId?: string | null;
  publishedToken?: string | null;
  status: 'draft' | 'sent' | 'signed' | 'declined';
  signatureReceipt?: ProposalSignatureReceipt | null;
}

export type FlowchartNodeKind = 'start' | 'step' | 'decision' | 'outcome';

export interface FlowchartNodeSpec {
  id: string;
  label: string;
  kind: FlowchartNodeKind;
}

export interface FlowchartEdgeSpec {
  id: string;
  fromId: string;
  toId: string;
  label?: string;
}

export interface FlowchartBlockConfig {
  title: string;
  direction: 'LR' | 'TB';
  shorthand: string;
  nodes: FlowchartNodeSpec[];
  edges: FlowchartEdgeSpec[];
}

export type DatabasePropertyType =
  | 'title'
  | 'unique_id'
  | 'status'
  | 'select'
  | 'multi_select'
  | 'date'
  | 'checkbox'
  | 'number'
  | 'url'
  | 'files'
  | 'email'
  | 'phone'
  | 'person'
  | 'created_time'
  | 'last_edited_time'
  | 'formula'
  | 'relation'
  | 'rollup'
  | 'button';

export type CategoryColorKey =
  | 'purple'
  | 'amber'
  | 'orange'
  | 'rose'
  | 'blue'
  | 'brown'
  | 'green'
  | 'gray';

export type ColumnCalculationType =
  | 'none'
  | 'count_all'
  | 'count_values'
  | 'count_empty'
  | 'sum'
  | 'avg';

export interface DatabaseStatusGroups {
  todo: string[];
  inProgress: string[];
  complete: string[];
}

export interface DatabaseProperty {
  id: string;
  name: string;
  type: DatabasePropertyType;
  options?: string[];
  optionColors?: Record<string, CategoryColorKey>;
  statusGroups?: DatabaseStatusGroups;
  uniqueIdPrefix?: string;
  formula?: string;
  format?: 'number' | 'currency' | 'percent';
  relationDatabasePageId?: string;
  twoWayRelation?: boolean;
  pairedRelationPropId?: string;
  rollupRelationPropId?: string;
  rollupTargetPropId?: string;
  rollupAggregation?: RollupAggregationType;
  buttonConfig?: ButtonAutomationSpec;
  sensitive?: boolean;
  width?: number;
  frozen?: boolean;
  hidden?: boolean;
  wrap?: boolean;
  calculation?: ColumnCalculationType;
}

export type DatabaseViewType =
  | 'table'
  | 'split'
  | 'canvas'
  | 'board'
  | 'list'
  | 'gallery'
  | 'timeline'
  | 'calendar'
  | 'form';

export type PropertyValue = string | number | boolean | string[];

export interface DatabaseRowComment {
  id: string;
  author: string;
  text: string;
  createdAt: number;
}

export interface DatabaseRow {
  id: string;
  pageId?: string;
  parentRowId?: string | null;
  blockedByRowIds?: string[];
  properties: Record<string, PropertyValue>;
  propertyHlcs?: Record<string, string>;
  cover?: string;
  icon?: string;
  isFavorite?: boolean;
  notes?: string;
  comments?: DatabaseRowComment[];
  createdAt?: number;
  createdBy?: string;
  updatedAt?: number;
  canvas?: SpatialBox;
  order: string;
  hlc: string;
  deleted?: boolean;
}

export type DatabaseFilterOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'is_empty'
  | 'is_not_empty'
  | 'is_checked'
  | 'is_unchecked'
  | 'gt'
  | 'lt';

export interface DatabaseFilterRule {
  id: string;
  propId: string;
  operator: DatabaseFilterOperator;
  value?: string;
}

export interface DatabaseSortRule {
  id: string;
  propId: string;
  direction: 'asc' | 'desc';
}

export interface DatabaseSavedView {
  id: string;
  name: string;
  layout: DatabaseViewType;
  filterConjunction: 'and' | 'or';
  filters: DatabaseFilterRule[];
  sorts: DatabaseSortRule[];
  groupByPropertyId?: string;
  hiddenPropertyIds?: string[];
}

export type CanvasWidgetKind =
  | 'kpi'
  | 'allocation_donut'
  | 'comparison_bar'
  | 'rebalance_bar'
  | 'trend_line';

export type CanvasKpiAggregation = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'delta';

export interface DatabaseCanvasWidget {
  id: string;
  kind: CanvasWidgetKind;
  title: string;
  subtitle?: string;
  span?: 1 | 2;
  format?: 'number' | 'currency' | 'percent';
  aggregation?: CanvasKpiAggregation;
  valuePropId?: string;
  secondaryPropId?: string;
  groupPropId?: string;
  labelPropId?: string;
  targetPctPropId?: string;
  datePropId?: string;
}

export interface DatabaseCanvasConfig {
  title?: string;
  subtitle?: string;
  stealthMode?: boolean;
  widgets: DatabaseCanvasWidget[];
  updatedAt: number;
}

export interface DatabaseSnapshotRecord {
  id: string;
  date: string;
  label: string;
  primaryTotal: number;
  secondaryTotal?: number;
  deltaTotal?: number;
  rowCount: number;
}

export type DatabaseAutomationAction =
  | {
      kind: 'set_property';
      targetPropId: string;
      value: PropertyValue;
    }
  | {
      kind: 'notify_inbox';
      recipient: string;
      messageTemplate: string;
    }
  | {
      kind: 'create_handoff';
      channelSlug?: string;
      summaryTemplate: string;
    };

export interface DatabaseAutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  triggerPropId: string;
  triggerEquals: string;
  actions: DatabaseAutomationAction[];
}

export interface DatabaseRowTemplate {
  id: string;
  name: string;
  icon?: string;
  defaultTitle?: string;
  defaultProperties: Record<string, PropertyValue>;
  bodyMarkdown?: string;
}

export interface DatabaseFormFieldConfig {
  propId: string;
  label?: string;
  required?: boolean;
  hidden?: boolean;
  helpText?: string;
}

export interface DatabaseFormConfig {
  title?: string;
  description?: string;
  submitLabel?: string;
  confirmationMessage?: string;
  requiredPropIds?: string[];
  hiddenPropIds?: string[];
  fields?: DatabaseFormFieldConfig[];
}

export interface DatabaseSyncSourceConfig {
  provider: 'notion' | 'github' | 'external_api';
  sourceLabel: string;
  externalId?: string;
  lastSyncedAt?: number;
  readOnlySync?: boolean;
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
  savedViews?: DatabaseSavedView[];
  activeViewId?: string;
  templates?: DatabaseRowTemplate[];
  formConfig?: DatabaseFormConfig;
  syncSource?: DatabaseSyncSourceConfig;
  schemaLocked?: boolean;
  nextUniqueIdSeq?: number;
  canvasConfig?: DatabaseCanvasConfig;
  snapshots?: DatabaseSnapshotRecord[];
  automations?: DatabaseAutomationRule[];
  hlc: string;
}

export interface PageStyle {
  font: 'sans' | 'serif' | 'mono';
  smallText: boolean;
  fullWidth: boolean;
}

export interface PageCompactedProvenanceMeta {
  archiveId: string;
  originalChars: number;
  digestChars: number;
  triggerReason: string;
  isShelvedFromSearch?: boolean;
  compactedAt: string;
  sweptTodoCount?: number;
  linkedSuccessorId?: string | null;
}

export interface NotionPage {
  id: string;
  importedSourceId?: string;
  title: string;
  icon: string;
  cover?: string | null;
  parentId: string | null;
  pageType: 'page' | 'database';
  objectType?: ObjectTypeId;
  objectProperties?: Record<string, PropertyValue>;
  dailyDate?: string;
  isDatabaseRowPage?: boolean;
  sourceDatabasePageId?: string;
  sourceRowId?: string;
  canvasMode?: 'document' | 'canvas';
  canvasViewport?: CanvasViewport;
  canvasEdges?: CanvasEdge[];
  canvasStrokes?: CanvasInkStroke[];
  isFavorite: boolean;
  isPinnedProject?: boolean;
  isTrashed: boolean;
  isReadOnly?: boolean;
  trashedAt?: number | null;
  mcpExposed: boolean;
  mcpConsentHlc?: string;
  compactionImmune?: boolean;
  compactedMeta?: PageCompactedProvenanceMeta | null;
  skillEnabled?: boolean;
  skillUses?: number;
  skillDescription?: string;
  skillDatabaseId?: string;
  viewCount?: number;
  tags: string[];
  style: PageStyle;
  blocks: Record<string, NotionBlock>;
  database?: NotionDatabase;
  order: string;
  createdAt: number;
  updatedAt: number;
  lastVisitedAt?: number;
  hlc: string;
}

export type AppViewId =
  | 'home'
  | 'library'
  | 'meetings'
  | 'projects'
  | 'clients'
  | 'page'
  | 'jarvis-agent'
  | 'context-compactor'
  | 'guardrails'
  | 'active-project-readiness'
  | 'daily-notes'
  | 'typed-objects'
  | 'knowledge-graph'
  | 'llm-wiki'
  | 'notebooklm'
  | 'agent-board'
  | 'github-hub'
  | 'enterprise-hub'
  | 'external-databases'
  | 'guide'
  | 'discord-bots'
  | 'api-registry';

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
  entityType: 'page' | 'today_planner';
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

export type OAuthProviderType = 'gemini_antigravity' | 'codex' | 'chatgpt' | 'claude' | 'custom';

export interface OAuthClientRecord {
  id: string;
  name: string;
  providerType: OAuthProviderType;
  clientId: string;
  redirectUris: string[];
  scopes: string[];
  allowedPageIds: string[];
  maxWritesPerHour: number;
  allowedChannels: string[];
  requireApprovalForDestructive: boolean;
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
export type AiProviderId = 'auto' | 'antigravity' | 'codex' | 'chatgpt' | 'claude' | 'custom' | 'gemini';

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

export interface AutoTagSuggestion {
  tag: string;
  confidence: number; // 0..1
  matchedTerms: string[];
  reason: string;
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
  tags: string[];
  suggestedTags?: AutoTagSuggestion[];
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

export interface ActivityHeatmapCell {
  dayIndex: number; // 0 = Mon .. 6 = Sun
  dayLabel: string; // Mon..Sun
  hour: number; // 0..23
  totalCount: number;
  handoffCount: number;
  messageCount: number;
  apiCount: number;
  topAgent: string | null;
}

export interface DowntimeWindow {
  startHour: number; // 0..23
  endHour: number; // 0..23 (inclusive hour bucket)
  durationHours: number;
  label: string;
}

export interface AgentActivityHeatmap {
  cells: ActivityHeatmapCell[]; // 7 * 24 = 168 cells
  maxTotalCount: number;
  maxHandoffCount: number;
  maxApiCount: number;
  totalEvents: number;
  peakCell: ActivityHeatmapCell | null;
  busiestHourOfDay: { hour: number; count: number; label: string } | null;
  downtimeWindows: DowntimeWindow[];
  longestDowntime: DowntimeWindow | null;
  activeHourBuckets: number; // out of 24 hours across the day with >= 1 event
  idleHourBuckets: number; // out of 24 hours with 0 events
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
  activityHeatmap: AgentActivityHeatmap;
}

// ---------------------------------------------------------------------------
// Enterprise Hub — Encrypted Storage & Attachment File Management
// ---------------------------------------------------------------------------
export type StorageManagedItemType =
  | 'attachment'
  | 'encrypted_tombstone'
  | 'encrypted_live'
  | 'crdt_delta'
  | 'local_cache';

export type StorageManagedStatus =
  | 'orphaned'
  | 'large'
  | 'duplicate'
  | 'stale_tombstone'
  | 'active';

export interface StorageManagedFileRecord {
  id: string;
  itemType: StorageManagedItemType;
  label: string;
  mimeType: string;
  category: string;
  targetType: string;
  targetId: string;
  sizeBytes: number;
  sha256: string | null;
  status: StorageManagedStatus;
  flags: Array<'orphaned' | 'large' | 'duplicate' | 'stale_tombstone'>;
  reason: string;
  prunable: boolean;
  protectedReason: string | null;
  uploadedBy: string | null;
  createdAt: string;
}

export interface StorageFileAuditSummary {
  totalItems: number;
  totalBytes: number;
  orphanedCount: number;
  orphanedBytes: number;
  largeCount: number;
  largeBytes: number;
  duplicateCount: number;
  duplicateBytes: number;
  tombstoneCount: number;
  tombstoneBytes: number;
  reclaimableCount: number;
  reclaimableBytes: number;
  largeThresholdBytes: number;
}

export interface StorageFileAuditResponse {
  scannedAt: string;
  largeThresholdBytes: number;
  summary: StorageFileAuditSummary;
  items: StorageManagedFileRecord[];
}

export interface StoragePruneResult {
  prunedCount: number;
  skippedCount: number;
  bytesReclaimed: number;
  auditHash: string;
  prunedIds: string[];
  rejectedIds: Array<{ id: string; reason: string }>;
  summary: StorageFileAuditSummary;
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
  syncReleases: boolean;
  mirrorToNotionPages: boolean;
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: number;
  docsPath: string;
  webhookHint: string;
  lastSyncedAt: string | null;
  lastSyncStatus: string;
  lastSyncSummary: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GitHubMirroredDocRecord {
  id: string;
  connectorId: string;
  repoFullName: string;
  branch: string;
  filePath: string;
  title: string;
  docKind: 'markdown' | 'overview';
  sha: string;
  rawMarkdown: string;
  formattedMarkdown: string;
  htmlUrl: string;
  agentDocId: string | null;
  lastSyncedAt: string;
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
  pageMode?: 'protected_pattern' | 'strict_verbatim_state' | 'strict_queue' | 'regular_note';
  stateChars?: number;
  historyChars?: number;
  budgetWarning?: 'OVER_STATE_BUDGET' | 'QUEUE_NEEDS_OWNER_COMPACT' | null;
  budgetWarningDetail?: string | null;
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
  queueStats?: {
    pageId: string;
    title: string;
    totalChars: number;
    stateAndListChars: number;
    historyChars: number;
    overQueueLimit: boolean;
    needsOwnerCompact: boolean;
  } | null;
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
  | 'status.changed'
  | 'block.tagged'
  | 'schedule.interval'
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
    | 'wait_duration'
    | 'move_to_board'
    | 'archive_row'
    | 'cleanup_inactive_rows'
    | 'update_page'
    | 'update_thread_fields'
    | 'post_system_comment'
    | 'add_clerk_flag'
    | 'run_board_clerk'
    | 'dispatch_workflow'
    | 'notify_webhook';
  params: Record<string, string | number | boolean>;
}

export type WorkflowNodeCategory = 'trigger' | 'condition' | 'wait' | 'action';

export interface WorkflowChainNode {
  id: string;
  category: WorkflowNodeCategory;
  kind: string;
  label: string;
  summary: string;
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
  logs?: string[];
  payloadSnapshot?: Record<string, unknown>;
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

// ---------------------------------------------------------------------------
// Discord Bot Runner, Scheduler, Page History, Approvals, Backups & API Registry
// ---------------------------------------------------------------------------

export type DiscordBotMode = 'event_bridge' | 'slash_command' | 'scheduled_dispatch';

export interface DiscordBotCommandSpec {
  name: string;
  description: string;
  responseTemplate: string;
  triggerWorkflowSlug?: string;
}

export interface DiscordBotRunRecord {
  id: string;
  botId: string;
  triggerType: string;
  commandName: string;
  status: 'success' | 'dry_run' | 'error';
  durationMs: number;
  summary: string;
  logs: string[];
  createdAt: string;
}

export interface DiscordBotConfigRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  mode: DiscordBotMode;
  applicationId: string;
  guildId: string;
  defaultChannelId: string;
  tokenSecretName: string;
  publicKeySecret: string;
  hasTokenSecret?: boolean;
  commands: DiscordBotCommandSpec[];
  triggerEvents: string[];
  scheduleMinutes: number;
  enabled: boolean;
  status: 'running' | 'paused' | 'error';
  runCount: number;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
  recentRuns?: DiscordBotRunRecord[];
}

export interface ScheduledWorkflowJobRecord {
  id: string;
  ruleId: string;
  ruleName: string;
  jobType: 'wait_hold' | 'interval_schedule';
  payload: Record<string, unknown>;
  runAt: string;
  status: 'queued' | 'completed' | 'cancelled' | 'failed';
  resultSummary: string;
  createdAt: string;
  executedAt: string | null;
}

export interface PageVersionSnapshotRecord {
  id: string;
  pageId: string;
  title: string;
  icon: string;
  markdown: string;
  authorName: string;
  reason: string;
  contentHash: string;
  snapshotMode: 'encrypted_full' | 'plaintext_markdown';
  triggerKind: 'auto' | 'manual' | 'pre_restore' | 'pre_trash';
  encryptedPayload?: string | null;
  payloadIv?: string | null;
  keyVersion?: number;
  pageType?: 'page' | 'database';
  blockCount?: number;
  rowCount?: number;
  createdAt: string;
}

export interface PendingAgentApprovalRecord {
  id: string;
  clientId: string;
  clientName: string;
  providerType: string;
  actionType: string;
  targetSummary: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface BackupSnapshotLogRecord {
  id: string;
  destination: string;
  fileName: string;
  sha256: string;
  byteSize: number;
  retentionTier: 'daily' | 'weekly' | 'manual';
  verifiedOk: boolean;
  verifiedAt: string | null;
  createdAt: string;
}

export type ApiRegistryCategory =
  | 'mcp_tools'
  | 'agent_board'
  | 'workflows'
  | 'discord_bots'
  | 'webhooks'
  | 'oauth_vault';

export interface ApiRegistryEntry {
  id: string;
  category: ApiRegistryCategory;
  protocol: 'REST' | 'MCP' | 'WEBHOOK' | 'OAUTH';
  method: string;
  path: string;
  title: string;
  summary: string;
  authScope: string;
  safeToTry?: boolean;
  sampleRequest?: Record<string, unknown>;
  sampleCurl: string;
  sampleMcpJsonRpc?: Record<string, unknown>;
}

export interface UnifiedApiRegistryManifest {
  name: string;
  version: string;
  generatedAt: string;
  origin: string;
  mcpEndpoint: string;
  oauthDiscoveryUrl: string;
  llmsTxtUrl: string;
  supportedProviders: string[];
  templateVariables: Array<{ token: string; description: string }>;
  eventTypes: string[];
  endpoints: ApiRegistryEntry[];
}

// ---------------------------------------------------------------------------
// Google Gemini Antigravity Direct OAuth Status
// ---------------------------------------------------------------------------

export interface AntigravityOAuthStatus {
  configured: boolean;
  connected: boolean;
  callbackUrl: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  scopes: string[];
  expiresAt: string | null;
  connectedAt: string | null;
  hasRefreshToken: boolean;
  routingActive: boolean;
}

// ---------------------------------------------------------------------------
// Hosted External Application Databases (AI Game LLM Memory, Graph & Board)
// ---------------------------------------------------------------------------

export type ExternalDbAppType = 'ai_game_memory' | 'agent_state' | 'telemetry' | 'custom';
export type ExternalDbSecurityMode = 'ed25519_ssh_sig' | 'ssh_tunnel_only' | 'hmac_sha256_timestamp';
export type ExternalDbNodeType = 'character' | 'location' | 'memory' | 'quest' | 'faction' | 'item' | 'fact';
export type ExternalDbCategory = 'episodic' | 'semantic' | 'relationship' | 'quest_state' | 'secret';
export type ExternalDbRecordStatus = 'active' | 'pinned' | 'consolidated' | 'forgotten';

export interface ExternalDbPublicKey {
  id: string;
  label: string;
  algorithm: 'ed25519';
  publicKeyPem: string;
  sshPublicKey: string;
  fingerprint: string;
  scopes: Array<'read' | 'write' | 'admin'>;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ExternalAppDatabaseRecord {
  id: string;
  slug: string;
  name: string;
  appType: ExternalDbAppType;
  description: string;
  encryptionMode: string;
  securityMode: ExternalDbSecurityMode;
  allowedPublicKeys: ExternalDbPublicKey[];
  ipAllowlist: string[];
  requireTimestampWindowSec: number;
  rateLimitPerMinute: number;
  defaultView: 'graph' | 'board' | 'table';
  boardGroupField: 'status' | 'category' | 'nodeType';
  recordCount: number;
  edgeCount: number;
  lastWriteAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalDbRecordItem {
  id: string;
  databaseId: string;
  saveSlot: string;
  gameTurn: number;
  externalKey: string;
  title: string;
  nodeType: ExternalDbNodeType;
  category: ExternalDbCategory;
  status: ExternalDbRecordStatus;
  importance: number;
  tags: string[];
  payload: Record<string, unknown>;
  payloadPreview: string;
  sourceApp: string;
  promptInjectionFlags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ExternalDbEdgeItem {
  id: string;
  databaseId: string;
  saveSlot: string;
  gameTurn: number;
  sourceRecordId: string;
  targetRecordId: string;
  relation: string;
  weight: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ExternalDbAccessLogItem {
  id: string;
  databaseId: string;
  keyLabel: string;
  authMethod: string;
  clientIp: string;
  method: string;
  path: string;
  statusCode: number;
  detail: string;
  createdAt: string;
}

export interface ExternalDbBranchSummary {
  saveSlot: string;
  recordCount: number;
  edgeCount: number;
  maxTurn: number;
  latestUpdatedAt: string | null;
}

export interface ExternalDbRecallHit {
  record: ExternalDbRecordItem;
  totalScore: number;
  semanticScore: number;
  importanceScore: number;
  graphBoost: number;
  matchedTerms: string[];
  connectedVia: string[];
}

export interface ExternalDbRecallResult {
  query: string;
  saveSlot: string;
  maxTurn: number | null;
  totalCandidates: number;
  hits: ExternalDbRecallHit[];
  safePromptBlock: string;
  flaggedInjectionCount: number;
}

export interface ExternalDbConsolidationResult {
  consolidated: boolean;
  saveSlot: string;
  mergedCount: number;
  summaryRecord: ExternalDbRecordItem | null;
  supersededKeys: string[];
  message: string;
}

// ---------------------------------------------------------------------------
// API / MCP Sandbox & Append-Only Agent Audit Trail
// ---------------------------------------------------------------------------

export type AgentAuditEnvironment = 'production' | 'sandbox';
export type AgentAuditProtocol = 'MCP' | 'REST' | 'EXTERNAL_DB';

export interface AgentAuditTrailRecord {
  id: string;
  seq: number;
  environment: AgentAuditEnvironment;
  protocol: AgentAuditProtocol;
  actor: string;
  clientId: string | null;
  method: string;
  path: string;
  toolName: string | null;
  targetResource: string;
  statusCode: number;
  durationMs: number;
  requestPayload: unknown;
  responsePayload: unknown;
  prevHash: string;
  entryHash: string;
  flaggedReason: string | null;
  createdAt: string;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtSeq: number | null;
  brokenEntryId: string | null;
  latestHash: string | null;
  verifiedAt: string;
}

export interface SandboxStateSummary {
  active: boolean;
  sessionId: string;
  seededAt: string;
  productionRowsTouched: 0;
  counts: {
    pages: number;
    threads: number;
    workflows: number;
    memories: number;
  };
  mutations: {
    created: number;
    updated: number;
    deleted: number;
    totalCalls: number;
  };
  recentMutations: Array<{
    id: string;
    operation: string;
    resource: string;
    timestamp: string;
  }>;
}

export interface SandboxExecutionResult {
  sandbox: true;
  productionRowsTouched: 0;
  statusCode: number;
  durationMs: number;
  method: string;
  path: string;
  toolName: string | null;
  targetResource: string;
  requestPayload: unknown;
  responsePayload: unknown;
  mutationSummary: string;
  sandboxState: SandboxStateSummary;
  auditEntryId: string | null;
}

// ---------------------------------------------------------------------------
// Post & Agent Board File Attachments (Online + Offline Queue)
// ---------------------------------------------------------------------------

export type AttachmentTargetType = 'thread' | 'message' | 'page';
export type AttachmentCategory = 'error_report' | 'log' | 'diff' | 'screenshot' | 'data' | 'file';
export type AttachmentSyncState = 'synced' | 'pending_upload' | 'local_only' | 'sync_error';

export interface PostAttachmentRecord {
  id: string;
  clientTempId?: string | null;
  targetType: AttachmentTargetType;
  targetId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  category: AttachmentCategory;
  description: string;
  uploadedBy: string;
  uploaderType: 'user' | 'agent';
  createdAt: string;
  syncState: AttachmentSyncState;
  cachedOffline?: boolean;
  syncError?: string | null;
}

// ---------------------------------------------------------------------------
// NotebookLM Library, Grounded Studio & Google Enterprise Connector
// ---------------------------------------------------------------------------

export type NotebookLmSourceType = 'text' | 'markdown' | 'url' | 'file' | 'folio_page' | 'agent_thread';

export type NotebookLmArtifactType =
  | 'video_overview'
  | 'audio_overview'
  | 'study_guide'
  | 'briefing_doc'
  | 'faq'
  | 'timeline'
  | 'mind_map';

export interface NotebookLmSourceRecord {
  id: string;
  notebookId: string;
  title: string;
  sourceType: NotebookLmSourceType;
  originUrl?: string | null;
  linkedPageId?: string | null;
  mimeType: string;
  contentText: string;
  wordCount: number;
  sha256: string;
  createdAt: string;
}

export interface VideoOverviewSlide {
  slideNumber: number;
  title: string;
  bulletPoints: string[];
  narrationScript: string;
  visualCue: string;
  accentColor: string;
  durationSec: number;
  citations: string[];
}

export interface AudioOverviewSegment {
  speaker: 'Host A' | 'Host B';
  text: string;
  citations: string[];
}

export interface NotebookLmArtifactRecord {
  id: string;
  notebookId: string;
  artifactType: NotebookLmArtifactType;
  title: string;
  status: 'ready' | 'generating' | 'error';
  summary: string;
  contentMarkdown: string;
  structuredJson: Record<string, unknown>;
  generatedBy: string;
  createdAt: string;
}

export interface NotebookLmCitation {
  index: number;
  sourceId: string;
  sourceTitle: string;
  excerpt: string;
}

export interface NotebookLmQueryRecord {
  id: string;
  notebookId: string;
  question: string;
  answerMarkdown: string;
  citations: NotebookLmCitation[];
  askedBy: string;
  createdAt: string;
}

export interface NotebookLmNotebookRecord {
  id: string;
  slug: string;
  title: string;
  description: string;
  icon: string;
  syncMode: 'local_studio' | 'enterprise_synced';
  enterpriseNotebookName?: string | null;
  lastSyncedAt?: string | null;
  sourceCount: number;
  artifactCount: number;
  queryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface NotebookLmNotebookDetail extends NotebookLmNotebookRecord {
  sources: NotebookLmSourceRecord[];
  artifacts: NotebookLmArtifactRecord[];
  queries: NotebookLmQueryRecord[];
}

export interface NotebookLmEnterpriseConfigRecord {
  enabled: boolean;
  projectId: string;
  location: string;
  endpointHost: string;
  oauthScope: string;
  hasAccessToken: boolean;
  lastSyncStatus: string;
  lastSyncAt: string | null;
}

// ---------------------------------------------------------------------------
// Active-Project Readiness Types (Sharing Roles, Comments, Inbox, MCP Writeback)
// ---------------------------------------------------------------------------

export type PageCollaboratorRole = 'viewer' | 'commenter' | 'editor';

export interface PageShareGrantRecord {
  id: string;
  workspaceId: string;
  pageId: string;
  granteeEmail: string;
  granteeName: string;
  role: PageCollaboratorRole;
  tokenPreview: string;
  invitedBy: string;
  revokedAt: string | null;
  createdAt: string;
  rawInviteToken?: string;
}

export interface PageCommentMessageRecord {
  id: string;
  threadId: string;
  authorName: string;
  authorEmail: string;
  bodyMarkdown: string;
  mentions: string[];
  createdAt: string;
}

export interface PageCommentThreadRecord {
  id: string;
  pageId: string;
  blockId: string | null;
  anchorQuote: string;
  status: 'open' | 'resolved';
  createdBy: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messages: PageCommentMessageRecord[];
}

export interface WorkspaceNotificationRecord {
  id: string;
  recipient: string;
  kind: 'mention' | 'comment_reply' | 'share_invite' | 'db_automation' | 'handoff';
  title: string;
  body: string;
  pageId: string | null;
  threadId: string | null;
  actorName: string;
  readAt: string | null;
  createdAt: string;
}

export interface McpPendingPageWriteRecord {
  id: string;
  pageId: string;
  actorName: string;
  operation: 'append_markdown' | 'append_handoff' | 'replace_with_digest' | 'restore_verbatim';
  heading: string;
  markdownPayload: string;
  linkedThreadId: string | null;
  archiveId?: string | null;
  meta?: Record<string, unknown>;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Daily Workspace Switch Spec Types (Home, Project Continuity, Evidence, Proposals, Resume Brief)
// ---------------------------------------------------------------------------

export type ExternalAuthorityKind = 'folio' | 'github';

export interface ExternalFieldAuthoritySpec {
  field: string;
  label: string;
  authority: ExternalAuthorityKind;
  sourceRef: string;
  sourceUrl?: string;
  lastValue: string;
  lastObservedAt: string;
  refreshStatus: 'ok' | 'disconnected' | 'failed';
  errorSummary?: string;
}

export type EvidenceSourceKind =
  | 'github_ci'
  | 'deployment'
  | 'runtime_check'
  | 'folio_page'
  | 'agent_audit';

export interface EvidenceReferenceRecord {
  id: string;
  projectId: string;
  claimKey: string;
  claimLabel: string;
  milestoneLabel?: string;
  sourceKind: EvidenceSourceKind;
  sourceLabel: string;
  sourceId: string;
  sourceUrl?: string;
  restrictedPageId?: string;
  subjectRevision: string;
  expectedRevision?: string;
  method: string;
  observedAt: string;
  expiresAt?: string;
  recordedBy: string;
  outcome: 'pass' | 'open' | 'failed';
  sourceRevoked?: boolean;
}

export type ChangeProposalType = 'task_update' | 'decision_draft' | 'document_edit';

export type ChangeProposalStatus =
  | 'pending'
  | 'approved_awaiting_client'
  | 'applied'
  | 'conflict'
  | 'revision_requested'
  | 'dismissed'
  | 'denied';

export interface ProposalSourceReference {
  label: string;
  targetId?: string;
  url?: string;
}

export interface ChangeProposalPatch {
  // task_update
  rowId?: string;
  propId?: string;
  propName?: string;
  beforePropValue?: PropertyValue;
  afterPropValue?: PropertyValue;
  // decision_draft
  decisionField?: string;
  beforeDecisionValue?: string;
  afterDecisionValue?: string;
  // document_edit
  blockId?: string;
  beforeContent?: string;
  afterContent?: string;
}

export interface ChangeProposalItem {
  id: string;
  workspaceId: string;
  projectId: string;
  proposalType: ChangeProposalType;
  title: string;
  authorName: string;
  authorKind: 'agent' | 'human';
  targetPageId: string;
  targetRowId?: string | null;
  targetSubId?: string | null;
  baseRevision: string;
  beforeSummary: string;
  afterSummary: string;
  patch: ChangeProposalPatch;
  sourceRefs: ProposalSourceReference[];
  status: ChangeProposalStatus;
  conflictSummary?: string | null;
  reviewerNote?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  receipt?: ApplicationReceiptItem | null;
}

export interface ApplicationReceiptItem {
  id: string;
  proposalId: string;
  projectId: string;
  targetPageId: string;
  outcome: 'applied' | 'conflict' | 'denied' | 'dismissed' | 'revision_requested';
  actorName: string;
  resultingRevision: string | null;
  updatedItemLink: string | null;
  reasonSummary: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Unified Agent Permissions Matrix, Per-Project Overrides & Delegation Receipts
// ---------------------------------------------------------------------------

export interface PermissionActorRecord {
  id: string;
  clientId: string;
  name: string;
  providerType: string;
  isBuiltInCopilot: boolean;
  scopes: string[];
  effectiveCapabilities: string[];
  presetId: 'read_only' | 'builder' | 'board_clerk' | 'full_delegate' | 'custom';
  allowedPageIds: string[];
  allowedChannels: string[];
  maxWritesPerHour: number;
  requireApprovalForDestructive: boolean;
  enabled: boolean;
  activeTokenCount: number;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ProjectPolicyOverrideRecord {
  id: string;
  projectId: string;
  projectTitle: string;
  autoEnabled: boolean | null;
  maxPageChars: number | null;
  targetDigestChars: number | null;
  staleDays: number | null;
  editCooldownMinutes: number | null;
  retirementWaitHours: number | null;
  activeCap: number | null;
  maxDetailsChars: number | null;
  ownerPageStateMaxChars: number | null;
  ownerPageBodyMaxChars: number | null;
  queueMaxChars: number | null;
  requireApprovalForRetirement: boolean | null;
  protectedPatterns: string[] | null;
  overriddenFields: string[];
  effective: {
    autoEnabled: boolean;
    maxPageChars: number;
    targetDigestChars: number;
    staleDays: number;
    editCooldownMinutes: number;
    retirementWaitHours: number;
    activeCap: number;
    maxDetailsChars: number;
    ownerPageStateMaxChars: number;
    ownerPageBodyMaxChars: number;
    queueMaxChars: number;
    requireApprovalForRetirement: boolean;
    protectedPatterns: string[];
  };
  updatedAt: string;
  createdAt: string;
}

export interface DelegationReceiptRecord {
  id: string;
  actorId: string;
  actorName: string;
  toolName: string;
  requiredScope: string;
  summary: string;
  targetType:
    | 'policy_update'
    | 'project_policy_override'
    | 'key_create'
    | 'key_update'
    | 'thread_create'
    | 'thread_update'
    | 'clerk_retire_batch'
    | 'page_compact'
    | 'guardrail_rule'
    | 'guardrail_incident'
    | 'resource_lock'
    | 'github_connector'
    | 'self_hosted_runner'
    | 'github_changeset'
    | 'github_changeset_rollback'
    | 'session_bootstrap'
    | 'monolith_shard';
  targetId: string;
  beforeSnapshot: Record<string, unknown>;
  afterSnapshot: Record<string, unknown>;
  undoneAt: string | null;
  undoneBy: string | null;
  createdAt: string;
  oneTimeAccessToken?: string | null;
}

export interface DelegationBlockedAction {
  toolName: string;
  requiredScope: string;
  reason: string;
}

export interface DelegationRunResponse {
  reply: string;
  receipts: DelegationReceiptRecord[];
  blockedActions: DelegationBlockedAction[];
  actorCapabilities: string[];
  toolCallsExecuted: Array<{
    toolName: string;
    ok: boolean;
    summary: string;
    receiptId?: string;
    blockedReason?: string;
    requiredScope?: string;
  }>;
  modelUsed: string;
}

// ---------------------------------------------------------------------------
// Universal Guardrails, Enforcement Rules, Drift Incidents, Locks & Gate Proofs
// ---------------------------------------------------------------------------

export type EnforcementRuleTypeId =
  | 'wip_cap'
  | 'require_lock'
  | 'require_proof'
  | 'optimistic_concurrency'
  | 'require_fields'
  | 'brief_invariant'
  | 'require_session_awareness'
  | 'anti_monolith_drift'
  | 'recursive_handoff_contract'
  | 'protected_paths'
  | 'equivalent_failure_cap';

export type EnforcementPlaneId = 'folio_mcp' | 'external_hook' | 'both' | 'brief_only';
export type EnforcementSeverityId = 'block' | 'warn';
export type GuardrailIncidentStatusId = 'open' | 'agreed' | 'enforced' | 'wont_fix';
export type IncidentEnforcementModeId =
  | 'unassigned'
  | 'folio_mcp_gate'
  | 'external_hook'
  | 'brief_invariant';

export interface EnforcementRuleRecord {
  id: string;
  projectId: string;
  name: string;
  description: string;
  ruleType: EnforcementRuleTypeId;
  enforcementPlane: EnforcementPlaneId;
  targetActions: string[];
  config: Record<string, unknown>;
  severity: EnforcementSeverityId;
  enabled: boolean;
  createdBy: string;
  hitCount: number;
  blockCount: number;
  lastEvaluatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GuardrailIncidentRecord {
  id: string;
  code: string;
  projectId: string;
  title: string;
  summary: string;
  causedBy: string;
  raisedBy: string;
  evidence: string;
  impact: string;
  counterpartyResponse: string;
  agreedRule: string;
  enforcementMode: IncidentEnforcementModeId;
  linkedRuleId: string | null;
  linkedRuleName: string | null;
  linkedRuleEnabled: boolean | null;
  status: GuardrailIncidentStatusId;
  createdAt: string;
  updatedAt: string;
}

export type ResourceLeaseStateId = 'active' | 'orphaned' | 'released';
export type ResourceLeaseModeId = 'exclusive' | 'shared_read';
export type ProofTierId = 'developer_test' | 'acceptance_gate' | 'runtime_witness';

export interface ResourceLockRecord {
  id: string;
  projectId: string;
  lockKey: string;
  holderActor: string;
  purpose: string;
  leaseToken: string;
  fencingToken: number;
  leaseState: ResourceLeaseStateId;
  leaseMode: ResourceLeaseModeId;
  reassignedFrom: string | null;
  reassignedReason: string | null;
  acquiredAt: string;
  expiresAt: string;
  updatedAt: string;
  isExpired: boolean;
  remainingSeconds: number;
}

export interface GateProofReceiptRecord {
  id: string;
  projectId: string;
  proofKind: string;
  proofTier: ProofTierId;
  subjectRef: string;
  status: 'passed' | 'failed';
  source: string;
  builderActor: string | null;
  summary: string;
  metrics: Record<string, unknown>;
  recordedBy: string;
  createdAt: string;
}

export interface GateViolationRecord {
  ruleId: string;
  ruleName: string;
  ruleType: EnforcementRuleTypeId;
  severity: EnforcementSeverityId;
  code: string;
  message: string;
  remediation: string;
}

export interface GateCheckResponse {
  allowed: boolean;
  statusCode: 200 | 409;
  plane: 'folio_mcp' | 'external_hook';
  projectId: string;
  action: string;
  actor: string;
  checkedRuleIds: string[];
  blockingViolations: GateViolationRecord[];
  warnings: GateViolationRecord[];
  activeInvariants: Array<{ ruleId: string; name: string; text: string }>;
  evaluatedAt: string;
}

export interface GuardrailsOverviewResponse {
  rules: EnforcementRuleRecord[];
  incidents: GuardrailIncidentRecord[];
  locks: ResourceLockRecord[];
  proofs: GateProofReceiptRecord[];
  boundedInvariants: {
    invariants: Array<{ ruleId: string; name: string; text: string }>;
    totalChars: number;
    droppedCount: number;
    maxInvariants: number;
    maxChars: number;
    markdownBlock: string;
  };
  stats: {
    totalRules: number;
    activeRules: number;
    totalIncidents: number;
    enforcedIncidents: number;
    openOrAgreedIncidents: number;
    activeLocks: number;
    recentProofs: number;
    totalBlocks: number;
    totalEvaluations: number;
  };
}

// ---------------------------------------------------------------------------
// Single-Board Forced Awareness Mission Control & Anti-500KB Monolith Firewall
// ---------------------------------------------------------------------------

export interface MissionControlDecisionEntry {
  id: string;
  ref: string;
  decision: string;
  area: string;
  status: string;
  blocksWork: boolean;
  defaultInForce: string;
  recommendation?: string;
  humanAnswer?: string;
  askedDate?: string;
}

export interface MissionControlAwarenessLease {
  lockId: string;
  actor: string;
  projectId: string;
  awarenessToken: string;
  isCurrentDigest: boolean;
  clientLabel: string;
  acquiredAt: string;
  expiresAt: string;
  remainingSeconds: number;
}

export interface MonolithShardReceiptRecord {
  archiveId: string;
  pageId: string;
  sourceTitle: string;
  originalChars: number;
  originalBytes: number;
  shardedChars: number;
  savedPercent: number;
  sha256Hash: string;
  verifiedIntegrity: boolean;
  promotedThreadsCount: number;
  extractedDecisionsCount: number;
  createdAt: string;
}

export interface NotionVaultDiagnostics {
  connected: boolean;
  connectedCount: number;
  workspaceName: string | null;
  oauthConfigured: boolean;
  tokenConfigured: boolean;
  storedUndecryptableCount: number;
  reconnectHint: string | null;
}

export interface MissionControlOverviewResponse {
  projectId: string;
  projectTitle: string;
  availableProjects: Array<{ id: string; title: string }>;
  packet: {
    projectId: string;
    projectTitle: string;
    generatedAt: string;
    awarenessToken: string;
    governanceDigestHash: string;
    charCount: number;
    maxPacketChars: number;
    estimatedTokens: number;
    openBlockingDecisionsCount: number;
    openDefaultInForceCount: number;
    activeQueueCount: number;
    unclosedFeedbackLoopsCount: number;
    verbatimStateExcerpt: string;
    openDecisions: MissionControlDecisionEntry[];
    activeQueue: Array<{
      id: string;
      title: string;
      kind: string;
      priority: string;
      status: string;
      verdict: string;
      fromAgent: string;
      toAgent: string;
      claimedBy: string | null;
      awaitingActor: string;
      lastCommitSha: string | null;
      summary: string | null;
      updatedAt: string;
    }>;
    markdownPacket: string;
  };
  activeAwarenessSessions: MissionControlAwarenessLease[];
  recentShardReceipts: MonolithShardReceiptRecord[];
  activeRecursiveRules: EnforcementRuleRecord[];
  notionDiagnostics: NotionVaultDiagnostics;
}

// ---------------------------------------------------------------------------
// Phase 1 Recursive Autonomy Pilot (Living Build Spec v0.6 + Willow's 4 Fixes)
// ---------------------------------------------------------------------------

export type GatewayOutcomeId =
  | 'accepted'
  | 'stale_claim'
  | 'conflict'
  | 'denied'
  | 'unknown_outcome';

export type AutonomyLadderRungId =
  | 'NOT_READY'
  | 'RUNG_1_READY'
  | 'RUNG_2_READY'
  | 'RUNG_3_READY';

export interface PinnedBootstrapManifestDto {
  manifestVersion: string;
  projectId: string;
  pilotRepo: string;
  pinnedCoreRef: string;
  pinnedCoreHash: string;
  pinnedAdapterRef: string;
  pinnedAdapterHash: string;
  manifestDigest: string;
  willowFixesApplied: boolean;
  bootstrapWordCount: number;
  bootstrapPromptText: string;
  protectedPaths: string[];
  independentVerifiers: string[];
  maxEquivalentFailures: number;
  threeStrikeThreshold: number;
  dailyBudgetUsd: number;
  dailyTokenCap: number;
  schemaValid: boolean;
  schemaErrors: string[];
  generatedAt: string;
}

export interface AutonomyMetricEntryDto {
  id: string;
  projectId: string;
  taskKey: string;
  actor: string;
  lane: 'light' | 'full';
  coordinationTokens: number;
  buildTokens: number;
  costUsd: number;
  wallSeconds: number;
  reworkRounds: number;
  escapedDefects: number;
  falseCompletionBlocked: number;
  equivalentFailureCount: number;
  outcome: 'VERIFIED' | 'PARTIAL' | 'FAILED' | 'BLOCKED' | 'TEST_DISPUTED';
  componentKey: string;
  notes: string;
  createdAt: string;
}

export interface AutonomyScorecardDto {
  totalRuns: number;
  verifiedRuns: number;
  disputedRuns: number;
  blockedOrFailedRuns: number;
  totalCoordinationTokens: number;
  totalBuildTokens: number;
  totalTokens: number;
  coordinationTokenSharePct: number;
  totalCostUsd: number;
  dailyBudgetUsd: number;
  budgetUtilizationPct: number;
  budgetExceeded: boolean;
  dailyTokenCap: number;
  tokenUtilizationPct: number;
  escapedDefectsTotal: number;
  falseCompletionBlockedTotal: number;
  avgReworkRounds: number;
  ladderRung: AutonomyLadderRungId;
  ladderLabel: string;
  unmetGatesForNextRung: string[];
}

export interface TaskFailureTrackerSummaryDto {
  taskKey: string;
  componentKey: string;
  failureSignature: string;
  consecutiveEquivalentCount: number;
  capReached: boolean;
  lastActor: string;
  lastSummary: string;
  lastAt: string;
}

export interface ComponentThreeStrikeAlertDto {
  componentKey: string;
  distinctFailureCount: number;
  threshold: number;
  triggered: boolean;
}

export interface ComplianceFaultCaseDto {
  id: string;
  brick: string;
  name: string;
  passed: boolean;
  expectedOutcome: string;
  actualOutcome: string;
  detail: string;
}

export interface ComplianceMatrixResultDto {
  passedCount: number;
  totalCount: number;
  allPassed: boolean;
  ranAt: string;
  cases: ComplianceFaultCaseDto[];
  specLintIssues: string[];
}

export interface AutonomyPilotOverviewResponse {
  projectId: string;
  manifest: PinnedBootstrapManifestDto;
  scorecard: AutonomyScorecardDto;
  recentMetrics: AutonomyMetricEntryDto[];
  locks: ResourceLockRecord[];
  orphanedLocksCount: number;
  failureTrackers: TaskFailureTrackerSummaryDto[];
  threeStrikeAlerts: ComponentThreeStrikeAlertDto[];
  disputedThreads: Array<{
    id: string;
    title: string;
    verdict: string;
    status: string;
    awaitingActor: string;
    summary: string | null;
    updatedAt: string;
  }>;
  complianceMatrix: ComplianceMatrixResultDto;
}


