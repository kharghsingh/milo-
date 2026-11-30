import { getSettings, logActivity, logUsage } from '../db.ts';
import { formatGeminiError, getGeminiClient } from './gemini.ts';

export type ProviderTier = 'free' | 'paid' | 'local';
export type ProviderVerifiedState = 'untested' | 'working' | 'unavailable' | 'rate_limited' | 'error';

export interface ProviderStatus {
  id: string;
  name: string;
  tier: ProviderTier;
  configured: boolean;
  enabled: boolean;
  available: boolean;
  verifiedState: ProviderVerifiedState;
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

interface ProviderRuntimeMetrics {
  verifiedState: ProviderVerifiedState;
  verifiedModel: string | null;
  pausedUntilMs: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  totalRequests: number;
  totalErrors: number;
  totalTokens: number;
}

const runtimeState: Record<string, ProviderRuntimeMetrics> = {};

function getMetrics(id: string): ProviderRuntimeMetrics {
  if (!runtimeState[id]) {
    runtimeState[id] = {
      verifiedState: 'untested',
      verifiedModel: null,
      pausedUntilMs: null,
      lastLatencyMs: null,
      lastError: null,
      totalRequests: 0,
      totalErrors: 0,
      totalTokens: 0,
    };
  }
  return runtimeState[id];
}

export function isFreeOnlyEnforced(): boolean {
  if (process.env.FREE_ONLY?.trim().toLowerCase() === 'true') return true;
  return getSettings().freeOnlyMode;
}

function getEnvKey(providerId: string): string | null {
  const map: Record<string, string | undefined> = {
    gemini: process.env.GEMINI_API_KEY,
    groq: process.env.GROQ_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    cerebras: process.env.CEREBRAS_API_KEY,
    huggingface: process.env.HUGGINGFACE_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    deepseek: process.env.DEEPSEEK_API_KEY,
    ollama: process.env.OLLAMA_BASE_URL,
  };
  const val = map[providerId]?.trim();
  if (!val || val === 'MY_GEMINI_API_KEY') return null;
  return val;
}

export function isProviderPaused(id: string): boolean {
  const m = getMetrics(id);
  if (!m.pausedUntilMs) return false;
  if (Date.now() >= m.pausedUntilMs) {
    m.pausedUntilMs = null;
    if (m.verifiedState === 'rate_limited') {
      m.verifiedState = 'untested';
    }
    return false;
  }
  return true;
}

export function pauseProvider(id: string, reason: string, cooldownMs = 5 * 60 * 1000) {
  const m = getMetrics(id);
  m.pausedUntilMs = Date.now() + cooldownMs;
  m.verifiedState = 'rate_limited';
  m.lastError = reason;
  m.totalErrors += 1;
}

export function recordProviderSuccess(id: string, model: string, latencyMs: number, tokens: number) {
  const m = getMetrics(id);
  m.verifiedState = 'working';
  m.verifiedModel = model;
  m.pausedUntilMs = null;
  m.lastLatencyMs = latencyMs;
  m.lastError = null;
  m.totalRequests += 1;
  m.totalTokens += tokens;
}

export function recordProviderError(id: string, errorMsg: string, latencyMs: number | null = null) {
  const m = getMetrics(id);
  m.verifiedState = 'error';
  m.lastError = errorMsg;
  if (latencyMs !== null) m.lastLatencyMs = latencyMs;
  m.totalRequests += 1;
  m.totalErrors += 1;
}

function sanitizeErrorMessage(raw: string): string {
  // Never reflect Bearer tokens or env keys in error strings
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(sk-|gsk_|hf_|AIza|csk-)[A-Za-z0-9._-]+/g, '[REDACTED]')
    .slice(0, 240);
}

interface ProviderDefinition {
  id: string;
  name: string;
  tier: ProviderTier;
  defaultModels: string[];
  description: string;
}

const PROVIDER_DEFS: ProviderDefinition[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    tier: 'free',
    defaultModels: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-3.8-flash-lite-tts', 'gemini-3.5-transcribe'],
    description: 'Primary free-tier reasoning, multimodal, voice, and Google Search grounding.',
  },
  {
    id: 'groq',
    name: 'Groq',
    tier: 'free',
    defaultModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b'],
    description: 'Ultra-fast free developer inference for chat and coding tasks.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (Free Tier)',
    tier: 'free',
    defaultModels: ['openrouter/free'],
    description: 'Dynamic zero-cost open-weight model router ($0 prompt/completion verified).',
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    tier: 'free',
    defaultModels: ['llama3.1-8b', 'gpt-oss-120b'],
    description: 'High-throughput wafer-scale inference (requires live verification).',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face Inference',
    tier: 'free',
    defaultModels: ['Qwen/Qwen2.5-7B-Instruct', 'meta-llama/Llama-3.1-8B-Instruct'],
    description: 'Open-weight inference router (requires verified free quota).',
  },
  {
    id: 'ollama',
    name: 'Local Ollama',
    tier: 'local',
    defaultModels: ['llama3.1', 'qwen2.5'],
    description: 'Local zero-cost private execution via OLLAMA_BASE_URL.',
  },
  {
    id: 'openai',
    name: 'OpenAI (Optional)',
    tier: 'paid',
    defaultModels: ['gpt-4o-mini', 'gpt-4o'],
    description: 'Optional paid provider. Strictly blocked when FREE_ONLY mode is active.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Optional)',
    tier: 'paid',
    defaultModels: ['claude-3-7-sonnet'],
    description: 'Optional paid provider. Strictly blocked when FREE_ONLY mode is active.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek (Optional)',
    tier: 'paid',
    defaultModels: ['deepseek-chat'],
    description: 'Optional paid provider. Strictly blocked when FREE_ONLY mode is active.',
  },
];

export async function getAllProvidersStatus(): Promise<ProviderStatus[]> {
  const settings = getSettings();
  const freeOnly = isFreeOnlyEnforced();

  let ollamaReachable = false;
  const ollamaUrl = getEnvKey('ollama');
  if (ollamaUrl) {
    try {
      const parsed = new URL(ollamaUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const res = await fetch(`${parsed.origin}/api/tags`, { signal: AbortSignal.timeout(1200) });
        ollamaReachable = res.ok;
      }
    } catch {
      ollamaReachable = false;
    }
  }

  return PROVIDER_DEFS.map((def) => {
    const m = getMetrics(def.id);
    const configured = def.id === 'ollama' ? ollamaReachable : Boolean(getEnvKey(def.id));
    const enabled = settings.enabledProviders[def.id] ?? (def.tier !== 'paid');
    const paused = isProviderPaused(def.id);
    const blockedByFreeOnly = freeOnly && def.tier === 'paid';
    const available = configured && enabled && !paused && !blockedByFreeOnly;

    let note = def.description;
    if (!configured) {
      note = `Not configured · set server env key to enable.`;
    } else if (blockedByFreeOnly) {
      note = `Blocked by FREE_ONLY cost protection.`;
    } else if (!enabled) {
      note = `Disabled by owner toggle.`;
    } else if (paused && m.pausedUntilMs) {
      note = `Rate-limited / paused until ${new Date(m.pausedUntilMs).toLocaleTimeString()} (${m.lastError || 'quota'}).`;
    } else if (m.verifiedState === 'working' && m.verifiedModel) {
      note = `Verified model: ${m.verifiedModel}${m.lastLatencyMs !== null ? ` (${m.lastLatencyMs}ms)` : ''}`;
    } else if (m.lastError) {
      note = m.lastError;
    }

    return {
      id: def.id,
      name: def.name,
      tier: def.tier,
      configured,
      enabled,
      available,
      verifiedState: !configured ? 'unavailable' : paused ? 'rate_limited' : m.verifiedState,
      verifiedModel: m.verifiedModel,
      pausedUntil: m.pausedUntilMs ? new Date(m.pausedUntilMs).toISOString() : null,
      lastLatencyMs: m.lastLatencyMs,
      lastError: m.lastError,
      totalRequests: m.totalRequests,
      totalErrors: m.totalErrors,
      totalTokens: m.totalTokens,
      models: def.defaultModels,
      note,
    };
  });
}

// ---- Real Provider Callers (OpenAI-compatible & Gemini) ----
export interface ProviderChatResult {
  provider: string;
  model: string;
  text: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
}

class ProviderHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function callOpenAICompatible(params: {
  providerId: string;
  endpoint: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  extraHeaders?: Record<string, string>;
  maxTokens?: number;
}): Promise<ProviderChatResult> {
  const started = Date.now();
  const res = await fetch(params.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
      ...(params.extraHeaders || {}),
    },
    body: JSON.stringify({
      model: params.model,
      max_tokens: params.maxTokens ?? 1024,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(20000),
  });

  const latencyMs = Date.now() - started;
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw new ProviderHttpError(sanitizeErrorMessage(`HTTP ${res.status}: ${bodyText || res.statusText}`), res.status);
  }

  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };

  const text = (data.choices?.[0]?.message?.content || '').trim();
  if (!text) {
    throw new ProviderHttpError('Provider returned empty completion text.', 502);
  }

  const actualModel = data.model || params.model;
  const inputTokens = data.usage?.prompt_tokens ?? Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
  const outputTokens = data.usage?.completion_tokens ?? Math.ceil(text.length / 4);

  recordProviderSuccess(params.providerId, actualModel, latencyMs, inputTokens + outputTokens);
  return {
    provider: params.providerId,
    model: actualModel,
    text,
    latencyMs,
    inputTokens,
    outputTokens,
  };
}

async function pickLiveModelFromEndpoint(
  url: string,
  apiKey: string,
  preferredIds: string[],
  filterFn?: (item: Record<string, unknown>) => boolean
): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
    const list = Array.isArray(json.data) ? json.data : [];
    const filtered = filterFn ? list.filter(filterFn) : list;
    const ids = filtered.map((m) => String(m.id || '')).filter(Boolean);
    for (const pref of preferredIds) {
      if (ids.includes(pref)) return pref;
    }
    return ids[0] || null;
  } catch {
    return null;
  }
}

export async function invokeProviderOnce(
  providerId: string,
  systemPrompt: string,
  userPrompt: string,
  modelOverride?: string
): Promise<ProviderChatResult> {
  const freeOnly = isFreeOnlyEnforced();
  const def = PROVIDER_DEFS.find((d) => d.id === providerId);
  if (!def) throw new Error(`Unknown provider: ${providerId}`);
  if (freeOnly && def.tier === 'paid') {
    throw new Error(`Provider ${def.name} is blocked because FREE_ONLY cost protection is enabled.`);
  }

  const metrics = getMetrics(providerId);

  if (providerId === 'gemini') {
    const ai = getGeminiClient();
    if (!ai) throw new ProviderHttpError('GEMINI_API_KEY not configured.', 401);
    const model = modelOverride || metrics.verifiedModel || 'gemini-4-hydrogen';
    if (freeOnly && ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon'].includes(model)) {
      throw new Error(`Model ${model} requires a paid Gemini key and is blocked under FREE_ONLY mode.`);
    }
    const started = Date.now();
    try {
      const res = await ai.models.generateContent({
        model,
        contents: userPrompt,
        config: { systemInstruction: systemPrompt },
      });
      const latencyMs = Date.now() - started;
      const text = (res.text || '').trim();
      if (!text) throw new Error('Gemini returned empty response.');
      const inputTokens = res.usageMetadata?.promptTokenCount ?? Math.ceil(userPrompt.length / 4);
      const outputTokens = res.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4);
      recordProviderSuccess('gemini', model, latencyMs, inputTokens + outputTokens);
      return { provider: 'gemini', model, text, latencyMs, inputTokens, outputTokens };
    } catch (err) {
      const msg = sanitizeErrorMessage(formatGeminiError(err));
      if (msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('rate limit')) {
        pauseProvider('gemini', msg);
      } else {
        recordProviderError('gemini', msg, Date.now() - started);
      }
      throw err;
    }
  }

  const key = getEnvKey(providerId);
  if (!key) throw new ProviderHttpError(`${def.name} API key is not configured.`, 401);

  try {
    if (providerId === 'groq') {
      const model =
        modelOverride ||
        metrics.verifiedModel ||
        (await pickLiveModelFromEndpoint('https://api.groq.com/openai/v1/models', key, def.defaultModels)) ||
        'llama-3.3-70b-versatile';
      return await callOpenAICompatible({
        providerId: 'groq',
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: key,
        model,
        systemPrompt,
        userPrompt,
      });
    }

    if (providerId === 'openrouter') {
      const model =
        modelOverride ||
        metrics.verifiedModel ||
        (await pickLiveModelFromEndpoint(
          'https://openrouter.ai/api/v1/models',
          key,
          ['openrouter/free', 'meta-llama/llama-3.3-70b-instruct:free', 'qwen/qwen3-coder:free'],
          (m) => {
            const pricing = m.pricing as { prompt?: string; completion?: string } | undefined;
            const idStr = String(m.id || '');
            return idStr.endsWith(':free') || idStr === 'openrouter/free' || (pricing?.prompt === '0' && pricing?.completion === '0');
          }
        )) ||
        'openrouter/free';
      // Enforce strictly zero-cost OpenRouter selection in FREE_ONLY mode
      if (freeOnly && model !== 'openrouter/free' && !model.endsWith(':free')) {
        throw new Error(`OpenRouter model ${model} is not marked :free under FREE_ONLY mode.`);
      }
      return await callOpenAICompatible({
        providerId: 'openrouter',
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: key,
        model,
        systemPrompt,
        userPrompt,
        extraHeaders: {
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'MILO Personal AI',
        },
      });
    }

    if (providerId === 'cerebras') {
      const model =
        modelOverride ||
        metrics.verifiedModel ||
        (await pickLiveModelFromEndpoint('https://api.cerebras.ai/v1/models', key, def.defaultModels)) ||
        'llama3.1-8b';
      return await callOpenAICompatible({
        providerId: 'cerebras',
        endpoint: 'https://api.cerebras.ai/v1/chat/completions',
        apiKey: key,
        model,
        systemPrompt,
        userPrompt,
      });
    }

    if (providerId === 'huggingface') {
      const model = modelOverride || metrics.verifiedModel || 'Qwen/Qwen2.5-7B-Instruct';
      return await callOpenAICompatible({
        providerId: 'huggingface',
        endpoint: 'https://router.huggingface.co/v1/chat/completions',
        apiKey: key,
        model,
        systemPrompt,
        userPrompt,
      });
    }

    if (providerId === 'ollama') {
      const base = new URL(key).origin;
      const started = Date.now();
      const model = modelOverride || metrics.verifiedModel || 'llama3.1';
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) throw new ProviderHttpError(`Ollama HTTP ${res.status}`, res.status);
      const data = (await res.json()) as { message?: { content?: string } };
      const text = (data.message?.content || '').trim();
      if (!text) throw new Error('Ollama returned empty content.');
      const inputTokens = Math.ceil(userPrompt.length / 4);
      const outputTokens = Math.ceil(text.length / 4);
      recordProviderSuccess('ollama', model, latencyMs, inputTokens + outputTokens);
      return { provider: 'ollama', model, text, latencyMs, inputTokens, outputTokens };
    }

    if (providerId === 'openai') {
      return await callOpenAICompatible({
        providerId: 'openai',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey: key,
        model: modelOverride || 'gpt-4o-mini',
        systemPrompt,
        userPrompt,
      });
    }

    if (providerId === 'deepseek') {
      return await callOpenAICompatible({
        providerId: 'deepseek',
        endpoint: 'https://api.deepseek.com/chat/completions',
        apiKey: key,
        model: modelOverride || 'deepseek-chat',
        systemPrompt,
        userPrompt,
      });
    }

    if (providerId === 'anthropic') {
      const started = Date.now();
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-3-7-sonnet-20250219',
          max_tokens: 1024,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: AbortSignal.timeout(20000),
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) throw new ProviderHttpError(`Anthropic HTTP ${res.status}`, res.status);
      const data = (await res.json()) as { content?: Array<{ text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
      const text = (data.content?.[0]?.text || '').trim();
      if (!text) throw new Error('Anthropic returned empty response.');
      const inputTokens = data.usage?.input_tokens ?? Math.ceil(userPrompt.length / 4);
      const outputTokens = data.usage?.output_tokens ?? Math.ceil(text.length / 4);
      recordProviderSuccess('anthropic', 'claude-3-7-sonnet-20250219', latencyMs, inputTokens + outputTokens);
      return { provider: 'anthropic', model: 'claude-3-7-sonnet-20250219', text, latencyMs, inputTokens, outputTokens };
    }

    throw new Error(`Unsupported provider ${providerId}`);
  } catch (err) {
    const status = err instanceof ProviderHttpError ? err.status : 0;
    const msg = sanitizeErrorMessage(err instanceof Error ? err.message : String(err));
    if (status === 429 || status === 402 || msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('quota')) {
      pauseProvider(providerId, msg);
    } else {
      recordProviderError(providerId, msg);
    }
    throw err;
  }
}

export async function verifyProvider(providerId: string): Promise<ProviderStatus> {
  const def = PROVIDER_DEFS.find((d) => d.id === providerId);
  if (!def) throw new Error(`Unknown provider: ${providerId}`);

  const key = getEnvKey(providerId);
  if (!key) {
    const m = getMetrics(providerId);
    m.verifiedState = 'unavailable';
    m.lastError = `Missing server environment variable for ${def.name}.`;
  } else if (isFreeOnlyEnforced() && def.tier === 'paid') {
    const m = getMetrics(providerId);
    m.verifiedState = 'unavailable';
    m.lastError = 'Skipped live call because FREE_ONLY cost protection is enabled.';
  } else {
    try {
      const testModel = providerId === 'gemini' ? 'gemini-3.1-flash-lite' : undefined;
      const res = await invokeProviderOnce(
        providerId,
        'You are running an authentication and latency verification probe.',
        'Reply with the single word: OK',
        testModel
      );
      logUsage({
        provider: res.provider,
        model: res.model,
        taskType: 'provider_verification',
        latencyMs: res.latencyMs,
        inputChars: 28,
        outputChars: res.text.length,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        status: 'ok',
      });
      logActivity({
        action: `Verified AI provider: ${def.name}`,
        actor: 'Model Router',
        toolUsed: res.model,
        approvalRequired: false,
        resultSummary: `Working in ${res.latencyMs}ms`,
        status: 'Success',
      });
    } catch {
      // Error already recorded cleanly inside invokeProviderOnce
    }
  }

  const all = await getAllProvidersStatus();
  return all.find((p) => p.id === providerId)!;
}

export async function verifyAllConfiguredProviders(): Promise<ProviderStatus[]> {
  for (const def of PROVIDER_DEFS) {
    if (getEnvKey(def.id)) {
      await verifyProvider(def.id);
    }
  }
  return getAllProvidersStatus();
}

export function getCandidateOrder(taskCategory: 'fast' | 'coding' | 'reasoning' | 'general'): string[] {
  const settings = getSettings();
  const freeOnly = isFreeOnlyEnforced();

  let baseOrder: string[];
  if (settings.privacyLocalFirst && getEnvKey('ollama')) {
    baseOrder = ['ollama', 'gemini', 'groq', 'openrouter', 'cerebras', 'huggingface'];
  } else if (taskCategory === 'fast' || taskCategory === 'coding') {
    baseOrder = ['groq', 'cerebras', 'gemini', 'openrouter', 'huggingface', 'ollama'];
  } else {
    baseOrder = ['gemini', 'groq', 'openrouter', 'cerebras', 'huggingface', 'ollama'];
  }

  // Filter strictly to enabled, configured, non-paused providers; NEVER silently include paid providers under FREE_ONLY
  const eligible = baseOrder.filter((id) => {
    const def = PROVIDER_DEFS.find((d) => d.id === id);
    if (!def) return false;
    if (freeOnly && def.tier === 'paid') return false;
    if (!(settings.enabledProviders[id] ?? true)) return false;
    if (!getEnvKey(id)) return false;
    if (isProviderPaused(id)) return false;
    return true;
  });

  // Only add optional paid providers if FREE_ONLY is explicitly false AND owner explicitly enabled them
  if (!freeOnly) {
    for (const paidId of ['openai', 'anthropic', 'deepseek']) {
      if (settings.enabledProviders[paidId] && getEnvKey(paidId) && !isProviderPaused(paidId)) {
        eligible.push(paidId);
      }
    }
  }

  return eligible;
}

export async function executeWithFallback(params: {
  taskCategory: 'fast' | 'coding' | 'reasoning' | 'general';
  systemPrompt: string;
  userPrompt: string;
  preferredCandidates?: string[];
}): Promise<ProviderChatResult & { usedFallback: boolean; attemptedProviders: string[] }> {
  const settings = getSettings();
  const freeOnly = isFreeOnlyEnforced();
  const rawCandidates = params.preferredCandidates?.length
    ? params.preferredCandidates
    : getCandidateOrder(params.taskCategory);

  const candidates = rawCandidates.filter((id) => {
    const def = PROVIDER_DEFS.find((d) => d.id === id);
    if (!def) return false;
    if (freeOnly && def.tier === 'paid') return false;
    if (!(settings.enabledProviders[id] ?? (def.tier !== 'paid'))) return false;
    if (!getEnvKey(id)) return false;
    if (isProviderPaused(id)) return false;
    return true;
  });

  if (candidates.length === 0) {
    throw new Error(
      'No eligible free AI provider is currently available. Check Settings > AI Providers to verify keys, clear paused rate-limits, or enable a provider.'
    );
  }

  const errors: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const pid = candidates[i];
    try {
      const modelOverride = pid === 'gemini' && params.taskCategory === 'fast' ? 'gemini-3.1-flash-lite' : undefined;
      const res = await invokeProviderOnce(pid, params.systemPrompt, params.userPrompt, modelOverride);
      if (i > 0) {
        logActivity({
          action: `Fallback routed to ${pid}`,
          actor: 'Model Router',
          toolUsed: res.model,
          approvalRequired: false,
          resultSummary: `Primary failed (${errors.join(' | ').slice(0, 100)})`,
          status: 'Info',
        });
      }
      return {
        ...res,
        usedFallback: i > 0,
        attemptedProviders: candidates.slice(0, i + 1),
      };
    } catch (err) {
      const msg = sanitizeErrorMessage(err instanceof Error ? err.message : String(err));
      errors.push(`${pid}: ${msg}`);
    }
  }

  throw new Error(`All eligible providers failed or reached rate limits (${errors.join(' · ')}).`);
}

async function streamOpenAICompatible(params: {
  providerId: string;
  endpoint: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  extraHeaders?: Record<string, string>;
  onToken: (chunk: string) => void;
  signal?: AbortSignal;
}): Promise<ProviderChatResult> {
  const started = Date.now();
  const res = await fetch(params.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
      ...(params.extraHeaders || {}),
    },
    body: JSON.stringify({
      model: params.model,
      max_tokens: 1400,
      stream: true,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    }),
    signal: params.signal ?? AbortSignal.timeout(25000),
  });

  if (!res.ok || !res.body) {
    const bodyText = await res.text().catch(() => '');
    throw new ProviderHttpError(sanitizeErrorMessage(`HTTP ${res.status}: ${bodyText || res.statusText}`), res.status);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let actualModel = params.model;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload) as {
          model?: string;
          choices?: Array<{ delta?: { content?: string } }>;
        };
        if (parsed.model) actualModel = parsed.model;
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          fullText += delta;
          params.onToken(delta);
        }
      } catch {
        // Ignore partial SSE JSON frame
      }
    }
  }

  const latencyMs = Date.now() - started;
  if (!fullText.trim()) {
    throw new ProviderHttpError('Stream returned empty completion text.', 502);
  }
  const inputTokens = Math.ceil((params.systemPrompt.length + params.userPrompt.length) / 4);
  const outputTokens = Math.ceil(fullText.length / 4);
  recordProviderSuccess(params.providerId, actualModel, latencyMs, inputTokens + outputTokens);
  return {
    provider: params.providerId,
    model: actualModel,
    text: fullText,
    latencyMs,
    inputTokens,
    outputTokens,
  };
}

export async function streamWithFallback(params: {
  taskCategory: 'fast' | 'coding' | 'reasoning' | 'general';
  systemPrompt: string;
  userPrompt: string;
  preferredCandidates?: string[];
  onToken: (chunk: string) => void;
  signal?: AbortSignal;
}): Promise<ProviderChatResult & { usedFallback: boolean; attemptedProviders: string[] }> {
  const settings = getSettings();
  const freeOnly = isFreeOnlyEnforced();
  const rawCandidates = params.preferredCandidates?.length
    ? params.preferredCandidates
    : getCandidateOrder(params.taskCategory);

  const candidates = rawCandidates.filter((id) => {
    const def = PROVIDER_DEFS.find((d) => d.id === id);
    if (!def) return false;
    if (freeOnly && def.tier === 'paid') return false;
    if (!(settings.enabledProviders[id] ?? (def.tier !== 'paid'))) return false;
    if (!getEnvKey(id)) return false;
    if (isProviderPaused(id)) return false;
    return true;
  });

  if (candidates.length === 0) {
    throw new Error(
      'No eligible free AI provider is currently available. Check Control Center > AI Providers to verify keys or enable a provider.'
    );
  }

  const errors: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const pid = candidates[i];
    const key = getEnvKey(pid);
    const metrics = getMetrics(pid);
    try {
      let res: ProviderChatResult;
      if (pid === 'groq' && key) {
        res = await streamOpenAICompatible({
          providerId: 'groq',
          endpoint: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: key,
          model: metrics.verifiedModel || 'llama-3.3-70b-versatile',
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          onToken: params.onToken,
          signal: params.signal,
        });
      } else if (pid === 'openrouter' && key) {
        const model = metrics.verifiedModel || 'openrouter/free';
        res = await streamOpenAICompatible({
          providerId: 'openrouter',
          endpoint: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: key,
          model,
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          extraHeaders: {
            'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
            'X-Title': 'MILO Personal AI',
          },
          onToken: params.onToken,
          signal: params.signal,
        });
      } else if (pid === 'cerebras' && key) {
        res = await streamOpenAICompatible({
          providerId: 'cerebras',
          endpoint: 'https://api.cerebras.ai/v1/chat/completions',
          apiKey: key,
          model: metrics.verifiedModel || 'llama3.1-8b',
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          onToken: params.onToken,
          signal: params.signal,
        });
      } else {
        const modelOverride = pid === 'gemini' && params.taskCategory === 'fast' ? 'gemini-3.1-flash-lite' : undefined;
        res = await invokeProviderOnce(pid, params.systemPrompt, params.userPrompt, modelOverride);
        params.onToken(res.text);
      }

      if (i > 0) {
        logActivity({
          action: `Fallback streamed via ${pid}`,
          actor: 'Model Router',
          toolUsed: res.model,
          approvalRequired: false,
          resultSummary: `Primary failed (${errors.join(' | ').slice(0, 100)})`,
          status: 'Info',
        });
      }
      return {
        ...res,
        usedFallback: i > 0,
        attemptedProviders: candidates.slice(0, i + 1),
      };
    } catch (err) {
      const status = err instanceof ProviderHttpError ? err.status : 0;
      const msg = sanitizeErrorMessage(err instanceof Error ? err.message : String(err));
      if (status === 429 || status === 402 || msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('quota')) {
        pauseProvider(pid, msg);
      } else {
        recordProviderError(pid, msg);
      }
      errors.push(`${pid}: ${msg}`);
    }
  }

  throw new Error(`All eligible providers failed or reached rate limits (${errors.join(' · ')}).`);
}
