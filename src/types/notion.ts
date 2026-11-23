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
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  messages?: AgentMessageRecord[];
}
