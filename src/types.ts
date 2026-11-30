export type NavSection =
  | 'home'
  | 'workspace'
  | 'projects'
  | 'memory'
  | 'twin'
  | 'voice'
  | 'browser'
  | 'log'
  | 'settings'
  | 'integrations'
  | 'roadmap'
  | 'about';

export type MemoryCategory =
  | 'Personal Information'
  | 'Preferences'
  | 'Communication Style'
  | 'Projects'
  | 'Important Decisions'
  | 'Goals'
  | 'Work Habits'
  | 'Daily Routines'
  | 'Likes & Dislikes'
  | 'Frequently Used Instructions'
  | 'Conversation Context'
  | 'Explicitly Saved';

export const MEMORY_CATEGORIES: MemoryCategory[] = [
  'Personal Information',
  'Preferences',
  'Communication Style',
  'Projects',
  'Important Decisions',
  'Goals',
  'Work Habits',
  'Daily Routines',
  'Likes & Dislikes',
  'Frequently Used Instructions',
  'Conversation Context',
  'Explicitly Saved',
];

export type TaskStatus =
  | 'Pending'
  | 'Planning'
  | 'Running'
  | 'Paused'
  | 'Waiting for Approval'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export type AutonomousLoopStage =
  | 'UNDERSTAND'
  | 'PLAN'
  | 'GET_PERMISSION'
  | 'EXECUTE'
  | 'OBSERVE'
  | 'VERIFY'
  | 'DETECT_PROBLEMS'
  | 'ANALYZE_ROOT_CAUSE'
  | 'RECOVER'
  | 'RETRY'
  | 'VERIFY_AGAIN'
  | 'COMPLETE'
  | 'REPORT';

export interface TaskExecutionLogEntry {
  stage: AutonomousLoopStage;
  message: string;
  detail?: string;
  timestamp: string;
  ok: boolean;
}

export interface ScopedPermissionItem {
  id: string;
  scope: string;
  tool: string;
  targetPattern: string;
  expiresAt: string | null;
  revoked: boolean;
  grantedBy: string;
  createdAt: string;
}

export type TaskPriority = 'Low' | 'Medium' | 'High' | 'Urgent';

export type AgentType =
  | 'Research Agent'
  | 'Coding Agent'
  | 'Planning Agent'
  | 'Writing Agent'
  | 'Data Analysis Agent'
  | 'Scheduling Agent'
  | 'Personal Assistant Agent';

export const AGENT_TYPES: AgentType[] = [
  'Personal Assistant Agent',
  'Research Agent',
  'Planning Agent',
  'Coding Agent',
  'Writing Agent',
  'Data Analysis Agent',
  'Scheduling Agent',
];

export type EmotionSignal =
  | 'neutral'
  | 'frustrated'
  | 'confused'
  | 'excited'
  | 'stressed'
  | 'urgent'
  | 'satisfied';

export type RoutingMode = 'auto' | 'fast' | 'deep' | 'research' | 'council';

export interface AuthStatus {
  initialized: boolean;
  envOverride: boolean;
  ownerName: string;
  authenticated: boolean;
}

export interface ProviderStatus {
  id: string;
  name: string;
  tier: 'free' | 'paid' | 'local';
  configured: boolean;
  enabled: boolean;
  available: boolean;
  verifiedState: 'untested' | 'working' | 'unavailable' | 'rate_limited' | 'error';
  verifiedModel: string | null;
  pausedUntil: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  totalRequests: number;
  totalErrors: number;
  totalTokens: number;
  models: string[];
  note: string;
}

export type VoiceConversationMode = 'wake_word' | 'continuous' | 'push_to_talk';
export type MemoryPermissionMode = 'ask_before_saving' | 'explicit_only';

export interface OwnerSettings {
  preferredProvider: string;
  routingMode: RoutingMode;
  freeOnlyMode: boolean;
  enabledProviders: Record<string, boolean>;
  privacyLocalFirst: boolean;
  personalityTone: 'balanced' | 'friendly' | 'professional' | 'casual';
  responseLength: 'concise' | 'balanced' | 'detailed';
  primaryLanguage: string;
  voiceName: string;
  speechSpeed: number;
  autoSpeak: boolean;
  voiceEnabled: boolean;
  wakeWordEnabled: boolean;
  voiceConversationMode: VoiceConversationMode;
  memoryPermissionMode: MemoryPermissionMode;
  notificationsEnabled: boolean;
  autoMemoryExtraction: boolean;
}

export interface DiscoveryState {
  status: 'not_started' | 'in_progress' | 'completed' | 'skipped';
  askedTopics: string[];
  learnedSummary: string[];
  updatedAt: string;
}

export interface PerformanceMetrics {
  requestId: string;
  provider: string;
  model: string;
  intent: string;
  classificationMs: number;
  memoryRetrievalMs: number;
  firstTokenMs: number;
  totalMs: number;
  firstAudioMs?: number;
  multiModelInvoked: boolean;
  timestamp: string;
}

export interface DigitalTwinProfile {
  ownerName: string;
  roleTitle: string;
  communicationStyle: string;
  workingStyle: string;
  goals: string[];
  preferredWorkflows: string[];
  frequentTools: string[];
  decisionPrinciples: string[];
  updatedAt: string;
}

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  content: string;
  source: string;
  relevanceScore: number;
  confidence: number;
  confirmationStatus: 'confirmed' | 'pending_confirmation';
  conflictWith: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  status: 'Active' | 'Paused' | 'Completed';
  progress: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationItem {
  id: string;
  title: string;
  projectId: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CitationItem {
  title: string;
  url: string;
}

export interface CouncilPerspective {
  role: string;
  model: string;
  summary: string;
}

export interface AttachmentPayload {
  name: string;
  mimeType: string;
  size: number;
  textContent?: string;
  base64Data?: string;
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  modelUsed: string | null;
  providerUsed: string | null;
  agentUsed: string | null;
  emotionSignal: EmotionSignal | null;
  citations: CitationItem[];
  council: CouncilPerspective[];
  attachments: Array<{ name: string; mimeType: string; size: number }>;
  latencyMs: number | null;
  createdAt: string;
}

export interface TaskPlanStep {
  step: number;
  title: string;
  detail: string;
  status: 'pending' | 'running' | 'done' | 'failed';
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  agentType: AgentType;
  projectId: string | null;
  plan: TaskPlanStep[];
  executionLog: TaskExecutionLogEntry[];
  attempts: number;
  maxRetries: number;
  recoveryNotes: string | null;
  paused: boolean;
  permissionScope: string | null;
  deliverableFiles: string[];
  progress: number;
  result: string | null;
  errorDetails: string | null;
  verified: boolean;
  requiresApproval: boolean;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface ReminderItem {
  id: string;
  title: string;
  dueAt: string;
  status: 'Pending' | 'Completed';
  createdAt: string;
}

export interface ActivityLogItem {
  id: string;
  action: string;
  actor: string;
  toolUsed: string;
  approvalRequired: boolean;
  resultSummary: string;
  status: 'Success' | 'Pending Approval' | 'Failed' | 'Info';
  createdAt: string;
}

export interface UsageLogItem {
  id: string;
  provider: string;
  model: string;
  taskType: string;
  latencyMs: number;
  inputChars: number;
  outputChars: number;
  inputTokens?: number;
  outputTokens?: number;
  status: 'ok' | 'fallback' | 'error';
  createdAt: string;
}

export interface IntegrationItem {
  id: string;
  provider: string;
  name: string;
  description: string;
  status: 'connected' | 'disconnected' | 'error';
  scopes: string[];
  availableActions: string[];
  lastSynced: string | null;
  accountLabel: string | null;
  errorMessage: string | null;
}

export type RobotVisualState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'executing'
  | 'waiting_permission'
  | 'problem_detected'
  | 'recovering'
  | 'completed'
  | 'interrupted'
  | 'error';

export interface BrowserActionStep {
  type: 'goto' | 'click' | 'fill' | 'extract' | 'search' | 'screenshot' | 'download';
  selector?: string;
  value?: string;
  url?: string;
  description?: string;
}

export interface BrowserStepResult {
  step: number;
  type: BrowserActionStep['type'];
  ok: boolean;
  detail: string;
}

export interface BrowserSessionItem {
  id: string;
  url: string;
  goal: string;
  actions: BrowserActionStep[];
  status: 'waiting_approval' | 'running' | 'completed' | 'denied' | 'failed';
  permissionPrompt: string;
  pageTitle: string | null;
  finalUrl: string | null;
  extractedText: string | null;
  screenshotBase64: string | null;
  stepResults: BrowserStepResult[];
  verified: boolean;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface WorkspaceFileItem {
  relativePath: string;
  size: number;
  updatedAt: string;
}
