import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  ActivityLogItem,
  BrowserActionStep,
  BrowserSessionItem,
  BrowserStepResult,
  ChatMessageItem,
  ConversationItem,
  DigitalTwinProfile,
  DiscoveryState,
  IntegrationItem,
  MemoryCategory,
  MemoryItem,
  OwnerSettings,
  ProjectItem,
  ReminderItem,
  ScopedPermissionItem,
  TaskExecutionLogEntry,
  TaskItem,
  UsageLogItem,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'milo.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS owner_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    owner_name TEXT NOT NULL,
    passcode_hash TEXT NOT NULL,
    passcode_salt TEXT NOT NULL,
    claimed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kv_store (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    project_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    model_used TEXT,
    provider_used TEXT,
    agent_used TEXT,
    emotion_signal TEXT,
    citations_json TEXT NOT NULL DEFAULT '[]',
    council_json TEXT NOT NULL DEFAULT '[]',
    attachments_json TEXT NOT NULL DEFAULT '[]',
    latency_ms INTEGER,
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL,
    relevance_score REAL NOT NULL DEFAULT 0.8,
    conflict_with TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    priority TEXT NOT NULL,
    status TEXT NOT NULL,
    agent_type TEXT NOT NULL,
    project_id TEXT,
    plan_json TEXT NOT NULL DEFAULT '[]',
    progress INTEGER NOT NULL DEFAULT 0,
    result TEXT,
    error_details TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    requires_approval INTEGER NOT NULL DEFAULT 0,
    approved_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS reminders (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    due_at TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activity_log (
    id TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    tool_used TEXT NOT NULL,
    approval_required INTEGER NOT NULL DEFAULT 0,
    result_summary TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS usage_log (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    task_type TEXT NOT NULL,
    latency_ms INTEGER NOT NULL,
    input_chars INTEGER NOT NULL,
    output_chars INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS integrations (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    actions_json TEXT NOT NULL DEFAULT '[]',
    last_synced TEXT,
    account_label TEXT,
    error_message TEXT,
    secret_token TEXT
  );

  CREATE TABLE IF NOT EXISTS browser_sessions (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    goal TEXT NOT NULL,
    actions_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL,
    permission_prompt TEXT NOT NULL,
    page_title TEXT,
    final_url TEXT,
    extracted_text TEXT,
    screenshot_base64 TEXT,
    step_results_json TEXT NOT NULL DEFAULT '[]',
    verified INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS scoped_permissions (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    tool TEXT NOT NULL,
    target_pattern TEXT NOT NULL,
    expires_at TEXT,
    revoked INTEGER NOT NULL DEFAULT 0,
    granted_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

// Safe incremental column migrations & fast retrieval indexes for existing databases
try {
  db.exec('ALTER TABLE usage_log ADD COLUMN input_tokens INTEGER DEFAULT 0');
} catch {
  // Column already exists
}
try {
  db.exec('ALTER TABLE usage_log ADD COLUMN output_tokens INTEGER DEFAULT 0');
} catch {
  // Column already exists
}
try {
  db.exec('ALTER TABLE memories ADD COLUMN confidence REAL NOT NULL DEFAULT 0.9');
} catch {
  // Column already exists
}
try {
  db.exec("ALTER TABLE memories ADD COLUMN confirmation_status TEXT NOT NULL DEFAULT 'confirmed'");
} catch {
  // Column already exists
}
for (const taskColSql of [
  "ALTER TABLE tasks ADD COLUMN execution_log_json TEXT NOT NULL DEFAULT '[]'",
  'ALTER TABLE tasks ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE tasks ADD COLUMN max_retries INTEGER NOT NULL DEFAULT 2',
  'ALTER TABLE tasks ADD COLUMN recovery_notes TEXT',
  'ALTER TABLE tasks ADD COLUMN paused INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE tasks ADD COLUMN permission_scope TEXT',
  "ALTER TABLE tasks ADD COLUMN deliverable_files_json TEXT NOT NULL DEFAULT '[]'",
]) {
  try {
    db.exec(taskColSql);
  } catch {
    // Column already exists
  }
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_memories_cat_rel ON memories(category, relevance_score DESC, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_conv_time ON messages(conversation_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_conversations_pin_upd ON conversations(pinned DESC, updated_at DESC);
`);

export const DEFAULT_SETTINGS: OwnerSettings = {
  preferredProvider: 'gemini',
  routingMode: 'auto',
  freeOnlyMode: true,
  enabledProviders: {
    gemini: true,
    groq: true,
    openrouter: true,
    cerebras: true,
    huggingface: true,
    openai: false,
    anthropic: false,
    deepseek: false,
    ollama: true,
  },
  privacyLocalFirst: false,
  personalityTone: 'balanced',
  responseLength: 'balanced',
  primaryLanguage: 'English',
  voiceName: 'Kore',
  speechSpeed: 1.0,
  autoSpeak: false,
  voiceEnabled: true,
  wakeWordEnabled: true,
  voiceConversationMode: 'wake_word',
  memoryPermissionMode: 'ask_before_saving',
  notificationsEnabled: true,
  autoMemoryExtraction: false,
};

export const DEFAULT_TWIN: DigitalTwinProfile = {
  ownerName: 'Owner',
  roleTitle: 'Founder & Builder',
  communicationStyle: 'Direct, structured, concise conclusions first, open to Hinglish & English.',
  workingStyle: 'Outcome-oriented, high-leverage sprints, prefers verified facts with sources over generic advice.',
  goals: [
    'Ship MILO as a reliable, owner-controlled personal AI operating system',
    'Automate daily research briefs and decision prep without sacrificing accuracy',
  ],
  preferredWorkflows: [
    'Morning priority review -> Research brief -> Deep work execution',
    'Require explicit approval before external emails, destructive actions, or account changes',
  ],
  frequentTools: ['Google Gemini', 'Web Research Grounding', 'GitHub', 'Task Orchestrator'],
  decisionPrinciples: [
    'Verify facts with primary sources before committing',
    'Never mark planned work as completed without verification',
  ],
  updatedAt: new Date().toISOString(),
};

function nowIso() {
  return new Date().toISOString();
}

export function newId(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

function seedDefaultsIfEmpty() {
  const settingsRow = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get('owner_settings');
  if (!settingsRow) {
    db.prepare('INSERT INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      'owner_settings',
      JSON.stringify(DEFAULT_SETTINGS),
      nowIso()
    );
  }

  const twinRow = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get('digital_twin');
  if (!twinRow) {
    db.prepare('INSERT INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      'digital_twin',
      JSON.stringify(DEFAULT_TWIN),
      nowIso()
    );
  }

  const projectCount = (db.prepare('SELECT COUNT(*) as count FROM projects').get() as { count: number }).count;
  if (projectCount === 0) {
    const ts = nowIso();
    db.prepare(
      'INSERT INTO projects (id, name, description, status, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'proj_milo_core',
      'MILO Core Platform',
      'Building the personal AI assistant, memory engine, digital twin, and autonomous task runner.',
      'Active',
      65,
      ts,
      ts
    );
  }

  const memCount = (db.prepare('SELECT COUNT(*) as count FROM memories').get() as { count: number }).count;
  if (memCount === 0) {
    const ts = nowIso();
    const initialMemories: Array<{ category: MemoryCategory; content: string; source: string; score: number }> = [
      {
        category: 'Communication Style',
        content: 'Owner prefers concise, direct executive summaries first, followed by structured reasoning and real citations.',
        source: 'Owner Profile Setup',
        score: 0.95,
      },
      {
        category: 'Preferences',
        content: 'Owner drinks black coffee in the morning and schedules deep technical work between 9:00 AM and 12:30 PM.',
        source: 'Explicitly Saved',
        score: 0.9,
      },
      {
        category: 'Important Decisions',
        content: 'External communications, account changes, and destructive operations always require explicit owner approval before execution.',
        source: 'MILO Governance Policy',
        score: 0.98,
      },
    ];
    for (const m of initialMemories) {
      db.prepare(
        'INSERT INTO memories (id, category, content, source, relevance_score, conflict_with, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(newId('mem'), m.category, m.content, m.source, m.score, null, ts, ts);
    }
  }

  const intCount = (db.prepare('SELECT COUNT(*) as count FROM integrations').get() as { count: number }).count;
  if (intCount === 0) {
    const defaults: Array<Omit<IntegrationItem, 'lastSynced' | 'accountLabel' | 'errorMessage'> & { secret?: string }> = [
      {
        id: 'int_web_search',
        provider: 'google-search',
        name: 'Web Search Grounding',
        description: 'Live web research and citation verification powered by Gemini Google Search grounding.',
        status: process.env.GEMINI_API_KEY ? 'connected' : 'disconnected',
        scopes: ['web.search', 'citations.read'],
        availableActions: ['Search live web', 'Verify claims', 'Extract source URLs'],
      },
      {
        id: 'int_github',
        provider: 'github',
        name: 'GitHub',
        description: 'Inspect repositories, issues, and pull requests using a verified Personal Access Token.',
        status: 'disconnected',
        scopes: ['repo.read', 'issues.read'],
        availableActions: ['List repositories', 'Inspect commits', 'Read issues'],
      },
      {
        id: 'int_gmail',
        provider: 'gmail',
        name: 'Gmail',
        description: 'Read threads and prepare draft replies with explicit owner approval.',
        status: 'disconnected',
        scopes: ['gmail.readonly', 'gmail.compose'],
        availableActions: ['Summarize inbox', 'Draft reply (approval required)'],
      },
      {
        id: 'int_gcal',
        provider: 'google-calendar',
        name: 'Google Calendar',
        description: 'Read upcoming schedule and prepare meeting briefs.',
        status: 'disconnected',
        scopes: ['calendar.readonly', 'calendar.events'],
        availableActions: ['Check agenda', 'Prepare meeting brief'],
      },
      {
        id: 'int_gdrive',
        provider: 'google-drive',
        name: 'Google Drive',
        description: 'Search and summarize project documents and notes.',
        status: 'disconnected',
        scopes: ['drive.readonly'],
        availableActions: ['Search documents', 'Extract project context'],
      },
      {
        id: 'int_notion',
        provider: 'notion',
        name: 'Notion',
        description: 'Sync workspace pages and structured knowledge bases.',
        status: 'disconnected',
        scopes: ['pages.read', 'databases.read'],
        availableActions: ['Read pages', 'Query task database'],
      },
      {
        id: 'int_files',
        provider: 'local-files',
        name: 'Workspace File Context',
        description: 'Upload documents, images, code files, and PDFs directly into MILO conversations.',
        status: 'connected',
        scopes: ['files.upload', 'files.analyze'],
        availableActions: ['Analyze PDF/Text/Code', 'Inspect images'],
      },
      {
        id: 'int_tasks',
        provider: 'task-engine',
        name: 'Autonomous Task Engine',
        description: 'Multi-step agent planning, approval gating, execution, and verification.',
        status: 'connected',
        scopes: ['tasks.plan', 'tasks.execute', 'tasks.verify'],
        availableActions: ['Plan task', 'Execute permitted agent workflow', 'Verify output'],
      },
    ];
    for (const item of defaults) {
      db.prepare(
        'INSERT INTO integrations (id, provider, name, description, status, scopes_json, actions_json, last_synced, account_label, error_message, secret_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        item.id,
        item.provider,
        item.name,
        item.description,
        item.status,
        JSON.stringify(item.scopes),
        JSON.stringify(item.availableActions),
        item.status === 'connected' ? nowIso() : null,
        item.status === 'connected' ? 'Server Runtime' : null,
        null,
        null
      );
    }
  }

  // Ensure Google Contacts integration card exists for existing databases
  db.prepare(
    'INSERT OR IGNORE INTO integrations (id, provider, name, description, status, scopes_json, actions_json, last_synced, account_label, error_message, secret_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    'int_contacts',
    'google-contacts',
    'Google Contacts',
    'Search, inspect, and manage your Google Contacts and directory profiles with explicit confirmation.',
    'disconnected',
    JSON.stringify(['contacts', 'contacts.readonly', 'directory.readonly']),
    JSON.stringify(['Search contacts', 'View profile info', 'Create/update contact (confirmation required)']),
    null,
    null,
    null,
    null
  );
}

seedDefaultsIfEmpty();

// ---- Write-Invalidated Fast Cache (Zero-Stale, <0.1ms reads) ----
let cachedSettings: OwnerSettings | null = null;
let cachedTwin: DigitalTwinProfile | null = null;
let cachedProjects: ProjectItem[] | null = null;
let cachedMemories: MemoryItem[] | null = null;
let cachedDiscovery: DiscoveryState | null = null;

// ---- Settings, Digital Twin & Personal Discovery ----
export function getSettings(): OwnerSettings {
  if (cachedSettings) return cachedSettings;
  const row = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get('owner_settings') as { value_json: string } | undefined;
  const parsed = row ? (JSON.parse(row.value_json) as Partial<OwnerSettings>) : {};
  const envFreeOnly = process.env.FREE_ONLY?.trim().toLowerCase() === 'true';
  cachedSettings = {
    ...DEFAULT_SETTINGS,
    ...parsed,
    freeOnlyMode: envFreeOnly ? true : (parsed.freeOnlyMode ?? DEFAULT_SETTINGS.freeOnlyMode),
    enabledProviders: {
      ...DEFAULT_SETTINGS.enabledProviders,
      ...(parsed.enabledProviders || {}),
    },
  };
  return cachedSettings;
}

export function saveSettings(partial: Partial<OwnerSettings>): OwnerSettings {
  const current = getSettings();
  const envFreeOnly = process.env.FREE_ONLY?.trim().toLowerCase() === 'true';
  const merged: OwnerSettings = {
    ...current,
    ...partial,
    freeOnlyMode: envFreeOnly ? true : (partial.freeOnlyMode ?? current.freeOnlyMode),
    enabledProviders: {
      ...current.enabledProviders,
      ...(partial.enabledProviders || {}),
    },
  };
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    'owner_settings',
    JSON.stringify(merged),
    nowIso()
  );
  cachedSettings = merged;
  return merged;
}

export function getDigitalTwin(): DigitalTwinProfile {
  if (cachedTwin) return cachedTwin;
  const row = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get('digital_twin') as { value_json: string } | undefined;
  const twin: DigitalTwinProfile = row ? { ...DEFAULT_TWIN, ...JSON.parse(row.value_json) } : { ...DEFAULT_TWIN };
  cachedTwin = twin;
  return twin;
}

export function saveDigitalTwin(partial: Partial<DigitalTwinProfile>): DigitalTwinProfile {
  const merged: DigitalTwinProfile = {
    ...getDigitalTwin(),
    ...partial,
    updatedAt: nowIso(),
  };
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    'digital_twin',
    JSON.stringify(merged),
    nowIso()
  );
  cachedTwin = merged;
  return merged;
}

export function getDiscoveryState(): DiscoveryState {
  if (cachedDiscovery) return cachedDiscovery;
  const row = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get('discovery_state') as
    | { value_json: string }
    | undefined;
  if (row) {
    cachedDiscovery = JSON.parse(row.value_json) as DiscoveryState;
    return cachedDiscovery;
  }
  // Preserve existing users: if conversations or custom memories already exist, mark completed automatically
  const convCount = (db.prepare('SELECT COUNT(*) as count FROM conversations').get() as { count: number }).count;
  const memCount = (db.prepare('SELECT COUNT(*) as count FROM memories').get() as { count: number }).count;
  const initial: DiscoveryState = {
    status: convCount > 0 || memCount > 3 ? 'completed' : 'not_started',
    askedTopics: [],
    learnedSummary: [],
    updatedAt: nowIso(),
  };
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    'discovery_state',
    JSON.stringify(initial),
    initial.updatedAt
  );
  cachedDiscovery = initial;
  return initial;
}

export function saveDiscoveryState(partial: Partial<DiscoveryState>): DiscoveryState {
  const current = getDiscoveryState();
  const merged: DiscoveryState = {
    ...current,
    ...partial,
    askedTopics: partial.askedTopics ?? current.askedTopics,
    learnedSummary: partial.learnedSummary ?? current.learnedSummary,
    updatedAt: nowIso(),
  };
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    'discovery_state',
    JSON.stringify(merged),
    merged.updatedAt
  );
  cachedDiscovery = merged;
  return merged;
}

// ---- Projects ----
export function listProjects(): ProjectItem[] {
  if (cachedProjects) return cachedProjects;
  const rows = db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
  cachedProjects = rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description),
    status: r.status as ProjectItem['status'],
    progress: Number(r.progress),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
  return cachedProjects;
}

export function createProject(input: { name: string; description: string; status?: ProjectItem['status']; progress?: number }): ProjectItem {
  const ts = nowIso();
  const id = newId('proj');
  const status = input.status ?? 'Active';
  const progress = Math.max(0, Math.min(100, input.progress ?? 0));
  db.prepare('INSERT INTO projects (id, name, description, status, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    input.name,
    input.description,
    status,
    progress,
    ts,
    ts
  );
  cachedProjects = null;
  return { id, name: input.name, description: input.description, status, progress, createdAt: ts, updatedAt: ts };
}

export function updateProject(id: string, patch: Partial<Pick<ProjectItem, 'name' | 'description' | 'status' | 'progress'>>): ProjectItem | null {
  const existing = listProjects().find((p) => p.id === id);
  if (!existing) return null;
  const updated: ProjectItem = {
    ...existing,
    ...patch,
    progress: patch.progress !== undefined ? Math.max(0, Math.min(100, patch.progress)) : existing.progress,
    updatedAt: nowIso(),
  };
  db.prepare('UPDATE projects SET name = ?, description = ?, status = ?, progress = ?, updated_at = ? WHERE id = ?').run(
    updated.name,
    updated.description,
    updated.status,
    updated.progress,
    updated.updatedAt,
    id
  );
  cachedProjects = null;
  return updated;
}

export function deleteProject(id: string): boolean {
  const info = db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  cachedProjects = null;
  return info.changes > 0;
}

// ---- Conversations & Messages ----
export function listConversations(): ConversationItem[] {
  const rows = db.prepare('SELECT * FROM conversations ORDER BY pinned DESC, updated_at DESC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    projectId: r.project_id ? String(r.project_id) : null,
    pinned: Boolean(r.pinned),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}

export function createConversation(input?: { title?: string; projectId?: string | null }): ConversationItem {
  const ts = nowIso();
  const id = newId('conv');
  const title = input?.title?.trim() || 'New Conversation';
  const projectId = input?.projectId ?? null;
  db.prepare('INSERT INTO conversations (id, title, project_id, pinned, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)').run(
    id,
    title,
    projectId,
    ts,
    ts
  );
  return { id, title, projectId, pinned: false, createdAt: ts, updatedAt: ts };
}

export function updateConversation(id: string, patch: Partial<Pick<ConversationItem, 'title' | 'pinned' | 'projectId'>>): ConversationItem | null {
  const existing = listConversations().find((c) => c.id === id);
  if (!existing) return null;
  const updated: ConversationItem = {
    ...existing,
    ...patch,
    updatedAt: nowIso(),
  };
  db.prepare('UPDATE conversations SET title = ?, pinned = ?, project_id = ?, updated_at = ? WHERE id = ?').run(
    updated.title,
    updated.pinned ? 1 : 0,
    updated.projectId,
    updated.updatedAt,
    id
  );
  return updated;
}

export function deleteConversation(id: string): boolean {
  const info = db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  return info.changes > 0;
}

export function getMessages(conversationId: string): ChatMessageItem[] {
  const rows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC').all(conversationId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    conversationId: String(r.conversation_id),
    role: r.role as 'user' | 'assistant',
    content: String(r.content),
    modelUsed: r.model_used ? String(r.model_used) : null,
    providerUsed: r.provider_used ? String(r.provider_used) : null,
    agentUsed: r.agent_used ? String(r.agent_used) : null,
    emotionSignal: r.emotion_signal ? (String(r.emotion_signal) as ChatMessageItem['emotionSignal']) : null,
    citations: JSON.parse(String(r.citations_json || '[]')),
    council: JSON.parse(String(r.council_json || '[]')),
    attachments: JSON.parse(String(r.attachments_json || '[]')),
    latencyMs: r.latency_ms !== null ? Number(r.latency_ms) : null,
    createdAt: String(r.created_at),
  }));
}

export function addMessage(msg: Omit<ChatMessageItem, 'id' | 'createdAt'> & { id?: string; createdAt?: string }): ChatMessageItem {
  const id = msg.id ?? newId('msg');
  const createdAt = msg.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, model_used, provider_used, agent_used, emotion_signal, citations_json, council_json, attachments_json, latency_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    msg.conversationId,
    msg.role,
    msg.content,
    msg.modelUsed,
    msg.providerUsed,
    msg.agentUsed,
    msg.emotionSignal,
    JSON.stringify(msg.citations ?? []),
    JSON.stringify(msg.council ?? []),
    JSON.stringify(msg.attachments ?? []),
    msg.latencyMs,
    createdAt
  );
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(createdAt, msg.conversationId);
  return {
    ...msg,
    id,
    createdAt,
  };
}

export function deleteMessage(id: string): boolean {
  const info = db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  return info.changes > 0;
}

// ---- Memories (with duplicate & conflict detection) ----
function normalizeWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = normalizeWords(a);
  const setB = normalizeWords(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function detectPotentialConflict(newContent: string, existing: MemoryItem[]): { duplicate?: MemoryItem; conflictWith?: string } {
  const lowerNew = newContent.toLowerCase();
  const negationPairs = [
    ['prefer', 'avoid'],
    ['like', 'dislike'],
    ['always', 'never'],
    ['morning', 'evening'],
    ['tea', 'coffee'],
    ['concise', 'detailed'],
  ];

  for (const m of existing) {
    const sim = jaccardSimilarity(newContent, m.content);
    if (sim >= 0.78) {
      return { duplicate: m };
    }
    if (sim >= 0.32) {
      const lowerOld = m.content.toLowerCase();
      for (const [a, b] of negationPairs) {
        if ((lowerNew.includes(a) && lowerOld.includes(b)) || (lowerNew.includes(b) && lowerOld.includes(a))) {
          return { conflictWith: m.id };
        }
      }
      if ((lowerNew.includes('not ') && !lowerOld.includes('not ')) || (!lowerNew.includes('not ') && lowerOld.includes('not '))) {
        return { conflictWith: m.id };
      }
    }
  }
  return {};
}

export function listMemories(): MemoryItem[] {
  if (cachedMemories) return cachedMemories;
  const rows = db.prepare('SELECT * FROM memories ORDER BY relevance_score DESC, updated_at DESC').all() as Array<Record<string, unknown>>;
  cachedMemories = rows.map((r) => ({
    id: String(r.id),
    category: r.category as MemoryCategory,
    content: String(r.content),
    source: String(r.source),
    relevanceScore: Number(r.relevance_score),
    confidence: r.confidence !== undefined && r.confidence !== null ? Number(r.confidence) : 0.9,
    confirmationStatus:
      r.confirmation_status === 'pending_confirmation' ? 'pending_confirmation' : 'confirmed',
    conflictWith: r.conflict_with ? String(r.conflict_with) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
  return cachedMemories;
}

export function saveMemory(input: {
  category: MemoryCategory;
  content: string;
  source?: string;
  relevanceScore?: number;
  confidence?: number;
  confirmationStatus?: 'confirmed' | 'pending_confirmation';
}): { memory: MemoryItem; deduplicated: boolean } {
  const existing = listMemories();
  const check = detectPotentialConflict(input.content, existing);
  const ts = nowIso();

  if (check.duplicate) {
    const updatedScore = Math.min(1, Math.max(check.duplicate.relevanceScore, input.relevanceScore ?? 0.85) + 0.03);
    const updatedConfidence = Math.min(1, Math.max(check.duplicate.confidence, input.confidence ?? 0.9));
    const nextConfirm =
      input.confirmationStatus === 'confirmed' ? 'confirmed' : check.duplicate.confirmationStatus;
    db.prepare(
      'UPDATE memories SET relevance_score = ?, confidence = ?, confirmation_status = ?, updated_at = ?, source = ? WHERE id = ?'
    ).run(updatedScore, updatedConfidence, nextConfirm, ts, input.source ?? check.duplicate.source, check.duplicate.id);
    cachedMemories = null;
    return {
      memory: {
        ...check.duplicate,
        relevanceScore: updatedScore,
        confidence: updatedConfidence,
        confirmationStatus: nextConfirm,
        updatedAt: ts,
      },
      deduplicated: true,
    };
  }

  const id = newId('mem');
  const score = Math.max(0.1, Math.min(1, input.relevanceScore ?? 0.85));
  const confidence = Math.max(0.1, Math.min(1, input.confidence ?? 0.9));
  const confirmationStatus = input.confirmationStatus ?? 'confirmed';
  const source = input.source ?? 'Conversation';
  const conflictWith = check.conflictWith ?? null;

  db.prepare(
    'INSERT INTO memories (id, category, content, source, relevance_score, confidence, confirmation_status, conflict_with, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, input.category, input.content, source, score, confidence, confirmationStatus, conflictWith, ts, ts);
  cachedMemories = null;

  return {
    memory: {
      id,
      category: input.category,
      content: input.content,
      source,
      relevanceScore: score,
      confidence,
      confirmationStatus,
      conflictWith,
      createdAt: ts,
      updatedAt: ts,
    },
    deduplicated: false,
  };
}

export function updateMemory(
  id: string,
  patch: Partial<Pick<MemoryItem, 'category' | 'content' | 'relevanceScore' | 'confidence' | 'confirmationStatus' | 'conflictWith'>>
): MemoryItem | null {
  const existing = listMemories().find((m) => m.id === id);
  if (!existing) return null;
  const updated: MemoryItem = {
    ...existing,
    ...patch,
    updatedAt: nowIso(),
  };
  db.prepare(
    'UPDATE memories SET category = ?, content = ?, relevance_score = ?, confidence = ?, confirmation_status = ?, conflict_with = ?, updated_at = ? WHERE id = ?'
  ).run(
    updated.category,
    updated.content,
    updated.relevanceScore,
    updated.confidence,
    updated.confirmationStatus,
    updated.conflictWith,
    updated.updatedAt,
    id
  );
  cachedMemories = null;
  return updated;
}

export function deleteMemory(id: string): boolean {
  db.prepare('UPDATE memories SET conflict_with = NULL WHERE conflict_with = ?').run(id);
  const info = db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  cachedMemories = null;
  return info.changes > 0;
}

export function retrieveRelevantMemories(query: string, limit = 6, includePending = false): MemoryItem[] {
  const all = listMemories().filter((m) => includePending || m.confirmationStatus === 'confirmed');
  if (!query.trim()) return all.slice(0, limit);
  const qWords = normalizeWords(query);
  const scored = all.map((m) => {
    const mWords = normalizeWords(m.content + ' ' + m.category);
    let overlap = 0;
    for (const w of qWords) {
      if (mWords.has(w)) overlap++;
    }
    const queryScore = qWords.size > 0 ? overlap / Math.max(1, Math.min(qWords.size, 6)) : 0;
    const total = queryScore * 0.65 + m.relevanceScore * 0.35;
    return { m, total };
  });
  scored.sort((a, b) => b.total - a.total);
  return scored.slice(0, limit).map((s) => s.m);
}

// ---- Tasks ----
export function listTasks(): TaskItem[] {
  const rows = db.prepare('SELECT * FROM tasks ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  return rows.map(mapTaskRow);
}

export function getTask(id: string): TaskItem | null {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapTaskRow(row) : null;
}

function mapTaskRow(r: Record<string, unknown>): TaskItem {
  return {
    id: String(r.id),
    title: String(r.title),
    description: String(r.description),
    priority: r.priority as TaskItem['priority'],
    status: r.status as TaskItem['status'],
    agentType: r.agent_type as TaskItem['agentType'],
    projectId: r.project_id ? String(r.project_id) : null,
    plan: JSON.parse(String(r.plan_json || '[]')),
    executionLog: JSON.parse(String(r.execution_log_json || '[]')) as TaskExecutionLogEntry[],
    attempts: r.attempts !== undefined && r.attempts !== null ? Number(r.attempts) : 0,
    maxRetries: r.max_retries !== undefined && r.max_retries !== null ? Number(r.max_retries) : 2,
    recoveryNotes: r.recovery_notes ? String(r.recovery_notes) : null,
    paused: Boolean(r.paused),
    permissionScope: r.permission_scope ? String(r.permission_scope) : null,
    deliverableFiles: JSON.parse(String(r.deliverable_files_json || '[]')) as string[],
    progress: Number(r.progress),
    result: r.result ? String(r.result) : null,
    errorDetails: r.error_details ? String(r.error_details) : null,
    verified: Boolean(r.verified),
    requiresApproval: Boolean(r.requires_approval),
    approvedAt: r.approved_at ? String(r.approved_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}

export function createTask(input: {
  title: string;
  description: string;
  priority?: TaskItem['priority'];
  agentType?: TaskItem['agentType'];
  projectId?: string | null;
  requiresApproval?: boolean;
  permissionScope?: string | null;
  maxRetries?: number;
}): TaskItem {
  const ts = nowIso();
  const id = newId('task');
  const priority = input.priority ?? 'Medium';
  const agentType = input.agentType ?? 'Personal Assistant Agent';
  const requiresApproval = Boolean(input.requiresApproval);
  const maxRetries = Math.max(0, Math.min(5, input.maxRetries ?? 2));
  db.prepare(
    `INSERT INTO tasks (id, title, description, priority, status, agent_type, project_id, plan_json, execution_log_json, attempts, max_retries, recovery_notes, paused, permission_scope, deliverable_files_json, progress, result, error_details, verified, requires_approval, approved_at, created_at, updated_at, completed_at)
     VALUES (?, ?, ?, ?, 'Pending', ?, ?, '[]', '[]', 0, ?, NULL, 0, ?, '[]', 0, NULL, NULL, 0, ?, NULL, ?, ?, NULL)`
  ).run(
    id,
    input.title,
    input.description,
    priority,
    agentType,
    input.projectId ?? null,
    maxRetries,
    input.permissionScope ?? null,
    requiresApproval ? 1 : 0,
    ts,
    ts
  );
  return getTask(id)!;
}

export function updateTask(id: string, patch: Partial<TaskItem>): TaskItem | null {
  const existing = getTask(id);
  if (!existing) return null;
  const updated: TaskItem = {
    ...existing,
    ...patch,
    updatedAt: nowIso(),
  };
  db.prepare(
    `UPDATE tasks SET title = ?, description = ?, priority = ?, status = ?, agent_type = ?, project_id = ?, plan_json = ?, execution_log_json = ?, attempts = ?, max_retries = ?, recovery_notes = ?, paused = ?, permission_scope = ?, deliverable_files_json = ?, progress = ?, result = ?, error_details = ?, verified = ?, requires_approval = ?, approved_at = ?, updated_at = ?, completed_at = ? WHERE id = ?`
  ).run(
    updated.title,
    updated.description,
    updated.priority,
    updated.status,
    updated.agentType,
    updated.projectId,
    JSON.stringify(updated.plan),
    JSON.stringify(updated.executionLog),
    updated.attempts,
    updated.maxRetries,
    updated.recoveryNotes,
    updated.paused ? 1 : 0,
    updated.permissionScope,
    JSON.stringify(updated.deliverableFiles),
    updated.progress,
    updated.result,
    updated.errorDetails,
    updated.verified ? 1 : 0,
    updated.requiresApproval ? 1 : 0,
    updated.approvedAt,
    updated.updatedAt,
    updated.completedAt,
    id
  );
  return updated;
}

export function deleteTask(id: string): boolean {
  const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  return info.changes > 0;
}

export function emergencyStopAllTasks(): { cancelledCount: number; cancelledIds: string[] } {
  const activeRows = db
    .prepare("SELECT id, title FROM tasks WHERE status IN ('Pending', 'Planning', 'Running', 'Paused', 'Waiting for Approval')")
    .all() as Array<{ id: string; title: string }>;
  const ts = nowIso();
  const cancelledIds: string[] = [];
  for (const row of activeRows) {
    const task = getTask(row.id);
    if (!task) continue;
    const nextLog: TaskExecutionLogEntry[] = [
      ...task.executionLog,
      {
        stage: 'REPORT',
        message: 'Emergency stop triggered by owner — task halted immediately.',
        timestamp: ts,
        ok: false,
      },
    ];
    updateTask(row.id, {
      status: 'Cancelled',
      paused: false,
      errorDetails: 'Stopped via Owner Emergency Stop.',
      executionLog: nextLog,
    });
    cancelledIds.push(row.id);
  }
  return { cancelledCount: cancelledIds.length, cancelledIds };
}

// ---- Scoped Permissions ----
export function grantScopedPermission(input: {
  scope: string;
  tool: string;
  targetPattern?: string;
  expiresInMinutes?: number | null;
  grantedBy?: string;
}): ScopedPermissionItem {
  const id = newId('perm');
  const createdAt = nowIso();
  const expiresAt =
    input.expiresInMinutes && input.expiresInMinutes > 0
      ? new Date(Date.now() + input.expiresInMinutes * 60000).toISOString()
      : null;
  const targetPattern = input.targetPattern?.trim() || '*';
  const grantedBy = input.grantedBy?.trim() || 'Owner';
  db.prepare(
    'INSERT INTO scoped_permissions (id, scope, tool, target_pattern, expires_at, revoked, granted_by, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)'
  ).run(id, input.scope.trim(), input.tool.trim(), targetPattern, expiresAt, grantedBy, createdAt);
  return {
    id,
    scope: input.scope.trim(),
    tool: input.tool.trim(),
    targetPattern,
    expiresAt,
    revoked: false,
    grantedBy,
    createdAt,
  };
}

export function listScopedPermissions(): ScopedPermissionItem[] {
  const rows = db.prepare('SELECT * FROM scoped_permissions ORDER BY created_at DESC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    scope: String(r.scope),
    tool: String(r.tool),
    targetPattern: String(r.target_pattern),
    expiresAt: r.expires_at ? String(r.expires_at) : null,
    revoked: Boolean(r.revoked),
    grantedBy: String(r.granted_by),
    createdAt: String(r.created_at),
  }));
}

export function hasActiveScopedPermission(scope: string, tool?: string): ScopedPermissionItem | null {
  const nowMs = Date.now();
  const all = listScopedPermissions();
  for (const p of all) {
    if (p.revoked) continue;
    if (p.expiresAt && new Date(p.expiresAt).getTime() <= nowMs) continue;
    const scopeMatch = p.scope === scope || p.scope === 'all';
    const toolMatch = !tool || p.tool === tool || p.tool === '*';
    if (scopeMatch && toolMatch) return p;
  }
  return null;
}

export function revokeScopedPermission(id: string): boolean {
  const info = db.prepare('UPDATE scoped_permissions SET revoked = 1 WHERE id = ?').run(id);
  return info.changes > 0;
}

export function revokeAllScopedPermissions(): number {
  const info = db.prepare('UPDATE scoped_permissions SET revoked = 1 WHERE revoked = 0').run();
  return Number(info.changes);
}

// ---- Reminders ----
export function listReminders(): ReminderItem[] {
  const rows = db.prepare('SELECT * FROM reminders ORDER BY due_at ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    dueAt: String(r.due_at),
    status: r.status as ReminderItem['status'],
    createdAt: String(r.created_at),
  }));
}

export function createReminder(input: { title: string; dueAt: string }): ReminderItem {
  const id = newId('rem');
  const createdAt = nowIso();
  db.prepare('INSERT INTO reminders (id, title, due_at, status, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    input.title,
    input.dueAt,
    'Pending',
    createdAt
  );
  return { id, title: input.title, dueAt: input.dueAt, status: 'Pending', createdAt };
}

export function toggleReminder(id: string, status: ReminderItem['status']): ReminderItem | null {
  const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  db.prepare('UPDATE reminders SET status = ? WHERE id = ?').run(status, id);
  return {
    id: String(row.id),
    title: String(row.title),
    dueAt: String(row.due_at),
    status,
    createdAt: String(row.created_at),
  };
}

export function deleteReminder(id: string): boolean {
  return db.prepare('DELETE FROM reminders WHERE id = ?').run(id).changes > 0;
}

// ---- Activity & Usage Logs ----
export function logActivity(entry: Omit<ActivityLogItem, 'id' | 'createdAt'>): ActivityLogItem {
  const id = newId('act');
  const createdAt = nowIso();
  db.prepare(
    'INSERT INTO activity_log (id, action, actor, tool_used, approval_required, result_summary, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    entry.action,
    entry.actor,
    entry.toolUsed,
    entry.approvalRequired ? 1 : 0,
    entry.resultSummary,
    entry.status,
    createdAt
  );
  return { id, ...entry, createdAt };
}

export function listActivity(limit = 100): ActivityLogItem[] {
  const rows = db.prepare('SELECT * FROM activity_log ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    action: String(r.action),
    actor: String(r.actor),
    toolUsed: String(r.tool_used),
    approvalRequired: Boolean(r.approval_required),
    resultSummary: String(r.result_summary),
    status: r.status as ActivityLogItem['status'],
    createdAt: String(r.created_at),
  }));
}

export function logUsage(entry: Omit<UsageLogItem, 'id' | 'createdAt'>): void {
  db.prepare(
    'INSERT INTO usage_log (id, provider, model, task_type, latency_ms, input_chars, output_chars, input_tokens, output_tokens, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    newId('usg'),
    entry.provider,
    entry.model,
    entry.taskType,
    entry.latencyMs,
    entry.inputChars,
    entry.outputChars,
    entry.inputTokens ?? Math.ceil(entry.inputChars / 4),
    entry.outputTokens ?? Math.ceil(entry.outputChars / 4),
    entry.status,
    nowIso()
  );
}

export function listUsage(limit = 100): UsageLogItem[] {
  const rows = db.prepare('SELECT * FROM usage_log ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    provider: String(r.provider),
    model: String(r.model),
    taskType: String(r.task_type),
    latencyMs: Number(r.latency_ms),
    inputChars: Number(r.input_chars),
    outputChars: Number(r.output_chars),
    inputTokens: r.input_tokens !== undefined ? Number(r.input_tokens) : 0,
    outputTokens: r.output_tokens !== undefined ? Number(r.output_tokens) : 0,
    status: r.status as UsageLogItem['status'],
    createdAt: String(r.created_at),
  }));
}

// ---- Integrations ----
export function listIntegrations(): IntegrationItem[] {
  const rows = db.prepare('SELECT * FROM integrations ORDER BY name ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    provider: String(r.provider),
    name: String(r.name),
    description: String(r.description),
    status: r.status as IntegrationItem['status'],
    scopes: JSON.parse(String(r.scopes_json || '[]')),
    availableActions: JSON.parse(String(r.actions_json || '[]')),
    lastSynced: r.last_synced ? String(r.last_synced) : null,
    accountLabel: r.account_label ? String(r.account_label) : null,
    errorMessage: r.error_message ? String(r.error_message) : null,
  }));
}

export function updateIntegrationStatus(
  id: string,
  patch: Partial<{ status: IntegrationItem['status']; lastSynced: string | null; accountLabel: string | null; errorMessage: string | null; secretToken: string | null }>
): IntegrationItem | null {
  const existing = db.prepare('SELECT * FROM integrations WHERE id = ?').get(id) as
    | {
        status: string;
        last_synced: string | null;
        account_label: string | null;
        error_message: string | null;
        secret_token: string | null;
      }
    | undefined;
  if (!existing) return null;
  db.prepare(
    'UPDATE integrations SET status = ?, last_synced = ?, account_label = ?, error_message = ?, secret_token = ? WHERE id = ?'
  ).run(
    patch.status ?? existing.status,
    patch.lastSynced !== undefined ? patch.lastSynced : existing.last_synced,
    patch.accountLabel !== undefined ? patch.accountLabel : existing.account_label,
    patch.errorMessage !== undefined ? patch.errorMessage : existing.error_message,
    patch.secretToken !== undefined ? patch.secretToken : existing.secret_token,
    id
  );
  return listIntegrations().find((i) => i.id === id) ?? null;
}

export function getIntegrationToken(id: string): string | null {
  const row = db.prepare('SELECT secret_token FROM integrations WHERE id = ?').get(id) as { secret_token: string | null } | undefined;
  return row?.secret_token ?? null;
}

// ---- Browser Automation Sessions ----
function mapBrowserRow(r: Record<string, unknown>): BrowserSessionItem {
  return {
    id: String(r.id),
    url: String(r.url),
    goal: String(r.goal),
    actions: JSON.parse(String(r.actions_json || '[]')) as BrowserActionStep[],
    status: r.status as BrowserSessionItem['status'],
    permissionPrompt: String(r.permission_prompt),
    pageTitle: r.page_title ? String(r.page_title) : null,
    finalUrl: r.final_url ? String(r.final_url) : null,
    extractedText: r.extracted_text ? String(r.extracted_text) : null,
    screenshotBase64: r.screenshot_base64 ? String(r.screenshot_base64) : null,
    stepResults: JSON.parse(String(r.step_results_json || '[]')) as BrowserStepResult[],
    verified: Boolean(r.verified),
    errorMessage: r.error_message ? String(r.error_message) : null,
    createdAt: String(r.created_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}

export function createBrowserSession(input: {
  url: string;
  goal: string;
  actions: BrowserActionStep[];
  permissionPrompt: string;
}): BrowserSessionItem {
  const id = newId('brw');
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO browser_sessions (id, url, goal, actions_json, status, permission_prompt, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.url, input.goal, JSON.stringify(input.actions), 'waiting_approval', input.permissionPrompt, createdAt);
  return getBrowserSession(id)!;
}

export function getBrowserSession(id: string): BrowserSessionItem | null {
  const row = db.prepare('SELECT * FROM browser_sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapBrowserRow(row) : null;
}

export function listBrowserSessions(limit = 30): BrowserSessionItem[] {
  const rows = db.prepare('SELECT * FROM browser_sessions ORDER BY created_at DESC LIMIT ?').all(limit) as Array<
    Record<string, unknown>
  >;
  return rows.map(mapBrowserRow);
}

export function updateBrowserSession(
  id: string,
  patch: Partial<{
    status: BrowserSessionItem['status'];
    pageTitle: string | null;
    finalUrl: string | null;
    extractedText: string | null;
    screenshotBase64: string | null;
    stepResults: BrowserStepResult[];
    verified: boolean;
    errorMessage: string | null;
    completedAt: string | null;
  }>
): BrowserSessionItem | null {
  const existing = getBrowserSession(id);
  if (!existing) return null;
  const next: BrowserSessionItem = {
    ...existing,
    ...patch,
  };
  db.prepare(
    `UPDATE browser_sessions SET status = ?, page_title = ?, final_url = ?, extracted_text = ?, screenshot_base64 = ?, step_results_json = ?, verified = ?, error_message = ?, completed_at = ? WHERE id = ?`
  ).run(
    next.status,
    next.pageTitle,
    next.finalUrl,
    next.extractedText,
    next.screenshotBase64,
    JSON.stringify(next.stepResults),
    next.verified ? 1 : 0,
    next.errorMessage,
    next.completedAt,
    id
  );
  return next;
}

export function exportAllOwnerData() {
  return {
    exportedAt: nowIso(),
    product: 'MILO',
    settings: getSettings(),
    digitalTwin: getDigitalTwin(),
    projects: listProjects(),
    memories: listMemories(),
    tasks: listTasks(),
    reminders: listReminders(),
    scopedPermissions: listScopedPermissions(),
    browserSessions: listBrowserSessions(30),
    conversations: listConversations().map((c) => ({
      ...c,
      messages: getMessages(c.id),
    })),
    activityLog: listActivity(250),
    usageLog: listUsage(250),
  };
}
