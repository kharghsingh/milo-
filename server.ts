import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  addMessage,
  createConversation,
  createProject,
  createReminder,
  createTask,
  deleteConversation,
  deleteMemory,
  deleteMessage,
  deleteProject,
  deleteReminder,
  deleteTask,
  emergencyStopAllTasks,
  exportAllOwnerData,
  getDigitalTwin,
  getDiscoveryState,
  getMessages,
  getSettings,
  getTask,
  grantScopedPermission,
  listActivity,
  listBrowserSessions,
  listConversations,
  listIntegrations,
  listMemories,
  listProjects,
  listReminders,
  listScopedPermissions,
  listTasks,
  listUsage,
  logActivity,
  logUsage,
  newId,
  retrieveRelevantMemories,
  revokeAllScopedPermissions,
  revokeScopedPermission,
  saveDigitalTwin,
  saveDiscoveryState,
  saveMemory,
  saveSettings,
  toggleReminder,
  updateConversation,
  updateIntegrationStatus,
  updateMemory,
  updateProject,
  updateTask,
} from './server/db.ts';
import { changeOwnerPasscode, claimOwnerAccess, getAuthStatus, loginOwner, requireOwner } from './server/auth.ts';
import { requireFirebaseAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  createCloudNoteForUser,
  deleteCloudNoteForUser,
  getOrCreateUser,
  listCloudNotesForUser,
} from './src/db/users.ts';
import { extractGroundingCitations, formatGeminiError, getGeminiClient } from './server/ai/gemini.ts';
import {
  buildConversationParts,
  buildSystemPrompt,
  executeAutoActions,
  extractPersonalMemoryProposal,
  fastClassifyRequest,
  getProvidersStatus,
  runCouncilSynthesis,
  runDedicatedResearch,
  selectModelForRequest,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
} from './server/ai/router.ts';
import { pauseTaskExecution, planAndExecuteTask, resumeTaskExecution } from './server/agents/orchestrator.ts';
import {
  getCandidateOrder,
  isFreeOnlyEnforced,
  pauseProvider,
  recordProviderSuccess,
  streamWithFallback,
  verifyAllConfiguredProviders,
  verifyProvider,
} from './server/ai/providers.ts';
import {
  denyBrowserSession,
  executeApprovedBrowserSession,
  getBrowserCapabilities,
  requestBrowserPermission,
} from './server/tools/browser.ts';
import {
  deleteWorkspaceFile,
  listWorkspaceFiles,
  readWorkspaceFile,
  resolveSafeWorkspacePath,
  writeWorkspaceFile,
} from './server/tools/workspace.ts';
import type {
  AttachmentPayload,
  BrowserActionStep,
  CitationItem,
  CouncilPerspective,
  EmotionSignal,
  MemoryCategory,
  PerformanceMetrics,
  RoutingMode,
} from './server/types.ts';

const recentLatencyMetrics: PerformanceMetrics[] = [];
function pushLatencyMetric(metric: PerformanceMetrics) {
  recentLatencyMetrics.unshift(metric);
  if (recentLatencyMetrics.length > 40) recentLatencyMetrics.length = 40;
}

const recentChatSubmissions = new Map<string, number>();
function isDuplicateRecentRequest(conversationId: string, message: string): boolean {
  const key = `${conversationId}:${message.trim().toLowerCase()}`;
  const now = Date.now();
  const prev = recentChatSubmissions.get(key);
  if (prev && now - prev < 1500) {
    return true;
  }
  recentChatSubmissions.set(key, now);
  if (recentChatSubmissions.size > 100) {
    for (const [k, ts] of recentChatSubmissions.entries()) {
      if (now - ts > 10000) recentChatSubmissions.delete(k);
    }
  }
  return false;
}

const PORT = Number(process.env.PORT || 3000);

const app = express();
app.use(express.json({ limit: '25mb' }));

// ---- Public Health & Auth Endpoints ----
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    product: 'MILO',
    geminiConfigured: Boolean(getGeminiClient()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/auth/status', (req, res) => {
  res.json(getAuthStatus(req));
});

app.post('/api/auth/claim', (req, res) => {
  const parsed = z
    .object({
      ownerName: z.string().min(1).max(60),
      passcode: z.string().min(4).max(128),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide an owner name and a passcode of at least 4 characters.' });
    return;
  }
  const result = claimOwnerAccess(parsed.data.ownerName, parsed.data.passcode);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  logActivity({
    action: 'Owner workspace claimed',
    actor: parsed.data.ownerName,
    toolUsed: 'Auth Bootstrap',
    approvalRequired: false,
    resultSummary: 'Owner credentials registered via scrypt hash',
    status: 'Success',
  });
  res.json({ token: result.token, ownerName: parsed.data.ownerName });
});

app.post('/api/auth/login', (req, res) => {
  const parsed = z.object({ passcode: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Passcode is required.' });
    return;
  }
  const result = loginOwner(parsed.data.passcode);
  if (!result.ok) {
    res.status(401).json({ error: result.error });
    return;
  }
  res.json({ token: result.token, ownerName: result.ownerName });
});

// ---- Cloud SQL + Firebase Auth Protected Endpoints ----
app.get('/api/cloud/me', requireFirebaseAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email || '';
    const displayName = typeof req.user!.name === 'string' ? req.user!.name : null;
    const user = await getOrCreateUser(uid, email, displayName);
    res.json({ user });
  } catch (error: any) {
    console.error('Failed to sync Cloud SQL user:', error);
    res.status(500).json({ error: error.message || 'Failed to sync user profile' });
  }
});

app.get('/api/cloud/notes', requireFirebaseAuth, async (req: AuthRequest, res) => {
  try {
    const notes = await listCloudNotesForUser(req.user!.uid);
    res.json({ notes });
  } catch (error: any) {
    console.error('Failed to fetch Cloud SQL notes:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch saved notes' });
  }
});

app.post('/api/cloud/notes', requireFirebaseAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      sourceType: z.enum(['drive', 'gmail', 'contacts', 'milo']),
      externalId: z.string().min(1).max(256),
      title: z.string().min(1).max(200),
      summary: z.string().min(1).max(2000),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cloud note payload.' });
    return;
  }
  try {
    const note = await createCloudNoteForUser(
      req.user!.uid,
      req.user!.email || '',
      typeof req.user!.name === 'string' ? req.user!.name : undefined,
      parsed.data
    );
    res.status(201).json({ note });
  } catch (error: any) {
    console.error('Failed to save Cloud SQL note:', error);
    res.status(500).json({ error: error.message || 'Failed to save cloud note' });
  }
});

app.delete('/api/cloud/notes/:id', requireFirebaseAuth, async (req: AuthRequest, res) => {
  const noteId = Number(req.params.id);
  if (!Number.isInteger(noteId) || noteId <= 0) {
    res.status(400).json({ error: 'Invalid note ID.' });
    return;
  }
  try {
    const deleted = await deleteCloudNoteForUser(req.user!.uid, noteId);
    if (!deleted) {
      res.status(404).json({ error: 'Note not found.' });
      return;
    }
    res.json({ ok: true });
  } catch (error: any) {
    console.error('Failed to delete Cloud SQL note:', error);
    res.status(500).json({ error: error.message || 'Failed to delete note' });
  }
});

// ---- Protected Owner API ----
app.use('/api', requireOwner);

app.post('/api/auth/change-passcode', (req, res) => {
  const parsed = z
    .object({
      currentPasscode: z.string().min(1),
      newPasscode: z.string().min(4).max(128),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Current passcode and a new passcode (min 4 chars) are required.' });
    return;
  }
  const result = changeOwnerPasscode(parsed.data.currentPasscode, parsed.data.newPasscode);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/providers/status', async (_req, res) => {
  const providers = await getProvidersStatus();
  res.json({
    providers,
    freeOnlyMode: isFreeOnlyEnforced(),
    envFreeOnlyLock: process.env.FREE_ONLY?.trim().toLowerCase() === 'true',
  });
});

app.post('/api/providers/:id/test', async (req, res) => {
  try {
    const provider = await verifyProvider(req.params.id);
    res.json({ provider });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
  }
});

app.post('/api/providers/test-all', async (_req, res) => {
  const providers = await verifyAllConfiguredProviders();
  res.json({ providers });
});

app.post('/api/providers/:id/toggle', (req, res) => {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid toggle payload.' });
    return;
  }
  const current = getSettings();
  const updated = saveSettings({
    enabledProviders: {
      ...current.enabledProviders,
      [req.params.id]: parsed.data.enabled,
    },
  });
  res.json({ settings: updated });
});

// ---- Conversations & Messages ----
app.get('/api/conversations', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  let items = listConversations();
  if (q) {
    items = items.filter((c) => c.title.toLowerCase().includes(q));
  }
  res.json({ conversations: items });
});

app.post('/api/conversations', (req, res) => {
  const parsed = z
    .object({
      title: z.string().max(160).optional(),
      projectId: z.string().nullable().optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation payload.' });
    return;
  }
  const conv = createConversation(parsed.data);
  res.status(201).json({ conversation: conv });
});

app.patch('/api/conversations/:id', (req, res) => {
  const parsed = z
    .object({
      title: z.string().min(1).max(160).optional(),
      pinned: z.boolean().optional(),
      projectId: z.string().nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload.' });
    return;
  }
  const updated = updateConversation(req.params.id, parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ conversation: updated });
});

app.delete('/api/conversations/:id', (req, res) => {
  const ok = deleteConversation(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/conversations/:id/messages', (req, res) => {
  res.json({ messages: getMessages(req.params.id) });
});

// ---- Chat Streaming (SSE, Zero-Blocking Classification + True Streaming) ----
app.post('/api/chat/stream', async (req, res) => {
  const parsed = z
    .object({
      conversationId: z.string().min(1),
      message: z.string().min(1).max(24000),
      mode: z.enum(['auto', 'fast', 'deep', 'research', 'council']).optional(),
      emotionOverride: z
        .enum(['neutral', 'frustrated', 'confused', 'excited', 'stressed', 'urgent', 'satisfied'])
        .optional(),
      attachments: z
        .array(
          z.object({
            name: z.string(),
            mimeType: z.string(),
            size: z.number(),
            textContent: z.string().optional(),
            base64Data: z.string().optional(),
          })
        )
        .optional(),
      regenerateLast: z.boolean().optional(),
      isVoiceMode: z.boolean().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat request.' });
    return;
  }

  const { conversationId, message, mode, emotionOverride, attachments = [], regenerateLast, isVoiceMode } = parsed.data;

  if (!regenerateLast && isDuplicateRecentRequest(conversationId, message)) {
    res.status(429).json({ error: 'Duplicate request ignored (already processing).' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const streamAbort = new AbortController();
  let clientClosed = false;
  req.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      streamAbort.abort();
    }
  });

  const sendEvent = (event: string, data: unknown) => {
    if (clientClosed || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const conv = listConversations().find((c) => c.id === conversationId);
    if (!conv) {
      sendEvent('error', { error: 'Conversation not found.' });
      res.end();
      return;
    }

    if (regenerateLast) {
      const existingMsgs = getMessages(conversationId);
      const last = existingMsgs[existingMsgs.length - 1];
      if (last && last.role === 'assistant') {
        deleteMessage(last.id);
      }
    } else {
      addMessage({
        conversationId,
        role: 'user',
        content: message,
        modelUsed: null,
        providerUsed: null,
        agentUsed: null,
        emotionSignal: null,
        citations: [],
        council: [],
        attachments: attachments.map((a) => ({ name: a.name, mimeType: a.mimeType, size: a.size })),
        latencyMs: null,
      });

      if (conv.title === 'New Conversation') {
        const autoTitle = message.replace(/\s+/g, ' ').trim().slice(0, 46);
        updateConversation(conversationId, { title: autoTitle || 'New Conversation' });
      }
    }

    const requestId = newId('req');
    const startedPerf = performance.now();
    const started = Date.now();

    // Instant <1ms rule-based pre-routing (eliminates full blocking pre-LLM round-trip)
    const classifyStart = performance.now();
    const analysis = fastClassifyRequest(message);
    const activeEmotion: EmotionSignal = emotionOverride ?? analysis.emotionSignal;
    const classificationMs = Math.round((performance.now() - classifyStart) * 100) / 100;

    // Cached SQLite retrieval & action setup
    const memStart = performance.now();
    const actionNotes = await executeAutoActions(analysis, conv.projectId);

    if (analysis.browserRequest) {
      try {
        const permissionSession = requestBrowserPermission(analysis.browserRequest);
        sendEvent('permission', { session: permissionSession });
        actionNotes.push(
          `Browser Permission Requested (${permissionSession.url}): Waiting for owner approval. Do NOT claim you opened or read the website yet — ask the owner to click Allow or Deny on the permission card.`
        );
      } catch (browserErr) {
        actionNotes.push(
          `Browser request blocked by security guard: ${browserErr instanceof Error ? browserErr.message : 'Unsafe URL'}`
        );
      }
    }

    const projectObj = conv.projectId ? listProjects().find((p) => p.id === conv.projectId) : null;
    const systemPrompt = buildSystemPrompt({
      query: message,
      emotionSignal: activeEmotion,
      languageDetected: analysis.languageDetected,
      projectContext: projectObj ? `${projectObj.name} (${projectObj.progress}%): ${projectObj.description}` : undefined,
      isVoiceMode,
    });
    const memoryRetrievalMs = Math.round((performance.now() - memStart) * 100) / 100;

    const hasAttachments = attachments.length > 0;
    const route = selectModelForRequest(analysis, mode as RoutingMode | undefined, hasAttachments);
    const eligible = getCandidateOrder(route.taskCategory);

    if (eligible.length === 0) {
      sendEvent('error', {
        error:
          'No eligible free AI provider is currently available. Please verify your provider API keys in Control Center > AI Providers & Privacy, or enable at least one free provider.',
      });
      res.end();
      return;
    }

    const citations: CitationItem[] = [];
    let council: CouncilPerspective[] = [];
    let fullText = '';
    let modelUsed = route.model;
    let providerUsed = route.provider;
    let usedFallback = false;
    let inputTokens = Math.ceil(message.length / 4);
    let outputTokens = 0;
    let firstTokenMs: number | null = null;
    const multiModelInvoked = Boolean(route.useCouncil);

    const emitToken = (chunkText: string) => {
      if (!chunkText) return;
      if (firstTokenMs === null) {
        firstTokenMs = Math.round(performance.now() - startedPerf);
      }
      fullText += chunkText;
      sendEvent('token', { text: chunkText });
    };

    if (route.useCouncil) {
      sendEvent('stage', { stage: 'Consulting AI Council' });
      const councilRes = await runCouncilSynthesis(message, systemPrompt, citations);
      council = councilRes.perspectives;
      modelUsed = councilRes.modelUsed;
      providerUsed = councilRes.providerUsed;
      emitToken(councilRes.synthesis);
    } else if (route.provider === 'gemini' && getGeminiClient()) {
      const ai = getGeminiClient()!;
      sendEvent('stage', {
        stage: route.useResearch ? 'Researching live web sources' : `Streaming via ${route.model}`,
      });

      const contents = buildConversationParts(conversationId, message, attachments as AttachmentPayload[]);
      const historyCount = getMessages(conversationId).length;
      const cleanContents =
        historyCount > 0 && !regenerateLast
          ? [
              ...contents.slice(0, -2),
              contents[contents.length - 1],
            ]
          : contents;

      const sysInstruction =
        actionNotes.length > 0
          ? `${systemPrompt}\n\n[Executed Workspace Actions to confirm clearly in your reply]:\n${actionNotes.join('\n')}`
          : systemPrompt;

      try {
        const stream = await ai.models.generateContentStream({
          model: route.model,
          contents: cleanContents,
          config: {
            systemInstruction: sysInstruction,
            tools: route.useResearch ? [{ googleSearch: {} }] : undefined,
            thinkingConfig: route.thinkingLevel ? { thinkingLevel: route.thinkingLevel } : undefined,
          },
        });

        for await (const chunk of stream) {
          if (streamAbort.signal.aborted || clientClosed) break;
          const chunkText = chunk.text;
          if (chunkText) emitToken(chunkText);
          const found = extractGroundingCitations(chunk);
          for (const c of found) {
            if (!citations.some((x) => x.url === c.url)) {
              citations.push(c);
            }
          }
        }
        outputTokens = Math.ceil(fullText.length / 4);
        if (fullText) {
          recordProviderSuccess('gemini', route.model, Date.now() - started, inputTokens + outputTokens);
        }
      } catch (geminiErr) {
        if (streamAbort.signal.aborted || clientClosed) {
          res.end();
          return;
        }
        const errText = formatGeminiError(geminiErr);
        if (errText.includes('429') || errText.toLowerCase().includes('quota') || errText.toLowerCase().includes('rate limit')) {
          pauseProvider('gemini', errText);
        }
        const fallbackCandidates = getCandidateOrder(route.taskCategory).filter((p) => p !== 'gemini');
        if (fallbackCandidates.length === 0) {
          throw geminiErr;
        }
        sendEvent('stage', { stage: `Gemini unavailable · streaming via ${fallbackCandidates[0]}` });
        const fbRes = await streamWithFallback({
          taskCategory: route.taskCategory,
          systemPrompt: sysInstruction,
          userPrompt: message,
          preferredCandidates: fallbackCandidates,
          onToken: emitToken,
          signal: streamAbort.signal,
        });
        modelUsed = fbRes.model;
        providerUsed = fbRes.provider;
        inputTokens = fbRes.inputTokens;
        outputTokens = fbRes.outputTokens;
        usedFallback = true;
      }
    } else {
      // Non-Gemini primary route (e.g. Groq or Cerebras) with real token streaming & automatic fallback
      sendEvent('stage', { stage: `Streaming via ${route.provider}` });
      const sysInstruction =
        actionNotes.length > 0
          ? `${systemPrompt}\n\n[Executed Workspace Actions to confirm clearly in your reply]:\n${actionNotes.join('\n')}`
          : systemPrompt;
      const historyTail = getMessages(conversationId)
        .slice(-7, -1)
        .map((m) => `${m.role === 'user' ? 'Owner' : 'MILO'}: ${m.content}`)
        .join('\n');
      const promptWithContext = historyTail ? `Recent context:\n${historyTail}\n\nCurrent Owner Message:\n${message}` : message;

      const resProvider = await streamWithFallback({
        taskCategory: route.taskCategory,
        systemPrompt: sysInstruction,
        userPrompt: promptWithContext,
        onToken: emitToken,
        signal: streamAbort.signal,
      });
      modelUsed = resProvider.model;
      providerUsed = resProvider.provider;
      inputTokens = resProvider.inputTokens;
      outputTokens = resProvider.outputTokens;
      usedFallback = resProvider.usedFallback;
    }

    if (clientClosed || streamAbort.signal.aborted) {
      res.end();
      return;
    }

    if (actionNotes.length > 0 && !fullText.includes(actionNotes[0].slice(0, 18))) {
      const suffix = `\n\n---\n**Actions Executed:**\n${actionNotes.map((n) => `- ${n}`).join('\n')}`;
      emitToken(suffix);
    }

    const totalMs = Math.round(performance.now() - startedPerf);
    const latencyMs = Date.now() - started;

    const assistantMsg = addMessage({
      conversationId,
      role: 'assistant',
      content: fullText.trim(),
      modelUsed,
      providerUsed,
      agentUsed: analysis.suggestedAgent,
      emotionSignal: activeEmotion,
      citations,
      council,
      attachments: [],
      latencyMs,
    });

    logUsage({
      provider: providerUsed,
      model: modelUsed,
      taskType: analysis.taskType,
      latencyMs,
      inputChars: message.length,
      outputChars: fullText.length,
      inputTokens,
      outputTokens: outputTokens || Math.ceil(fullText.length / 4),
      status: usedFallback ? 'fallback' : 'ok',
    });

    const perfMetrics: PerformanceMetrics = {
      requestId,
      intent: analysis.intent,
      classificationMs,
      memoryRetrievalMs,
      firstTokenMs: firstTokenMs ?? totalMs,
      totalMs,
      model: modelUsed,
      provider: providerUsed,
      multiModelInvoked,
      timestamp: new Date().toISOString(),
    };
    pushLatencyMetric(perfMetrics);
    sendEvent('metrics', perfMetrics);

    sendEvent('done', {
      message: assistantMsg,
      analysis: {
        intent: analysis.intent,
        complexity: analysis.complexity,
        emotionSignal: activeEmotion,
        languageDetected: analysis.languageDetected,
        agentUsed: analysis.suggestedAgent,
      },
    });

    // Post-turn non-blocking memory candidate extraction (0ms added to response TTFT)
    if (!analysis.memoryToSave) {
      const proposal = await extractPersonalMemoryProposal(message).catch(() => null);
      if (proposal && !clientClosed) {
        sendEvent('memory_proposal', { memory: proposal });
      }
    }

    // Track discovery progress unobtrusively when active
    const discovery = getDiscoveryState();
    if (discovery.status === 'in_progress') {
      const nextCount = discovery.askedTopics.length + 1;
      const nextTopics = [...discovery.askedTopics, `Turn ${nextCount}`];
      saveDiscoveryState({
        status: nextCount >= 5 ? 'completed' : 'in_progress',
        askedTopics: nextTopics,
        learnedSummary: [...discovery.learnedSummary, message.slice(0, 120)],
      });
    }

    res.end();
  } catch (err) {
    if (!clientClosed && !streamAbort.signal.aborted) {
      const errMsg = formatGeminiError(err);
      sendEvent('error', { error: errMsg });
    }
    res.end();
  }
});

// ---- Personal Discovery Endpoints ----
app.get('/api/discovery', (_req, res) => {
  res.json({ discovery: getDiscoveryState() });
});

app.post('/api/discovery/start', (_req, res) => {
  const discovery = saveDiscoveryState({ status: 'in_progress' });
  res.json({ discovery });
});

app.post('/api/discovery/skip', (_req, res) => {
  const discovery = saveDiscoveryState({ status: 'skipped' });
  res.json({ discovery });
});

app.post('/api/discovery/complete', (_req, res) => {
  const discovery = saveDiscoveryState({ status: 'completed' });
  res.json({ discovery });
});

app.post('/api/discovery/reset', (_req, res) => {
  const discovery = saveDiscoveryState({
    status: 'in_progress',
    askedTopics: [],
    learnedSummary: [],
  });
  res.json({ discovery });
});

// ---- Latency & Performance Diagnostics ----
app.get('/api/diagnostics/latency', (_req, res) => {
  res.json({ metrics: recentLatencyMetrics });
});

app.post('/api/diagnostics/latency/:requestId/audio', (req, res) => {
  const parsed = z.object({ firstAudioMs: z.number().min(0).max(120000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid firstAudioMs payload.' });
    return;
  }
  const target = recentLatencyMetrics.find((m) => m.requestId === req.params.requestId);
  if (target) {
    target.firstAudioMs = Math.round(parsed.data.firstAudioMs);
  }
  res.json({ ok: true, metric: target || null });
});

// ---- Memory Endpoints ----
app.get('/api/memories', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const category = typeof req.query.category === 'string' ? req.query.category : '';
  let items = q ? retrieveRelevantMemories(q, 50, true) : listMemories();
  if (category && category !== 'All') {
    items = items.filter((m) => m.category === category);
  }
  res.json({ memories: items });
});

app.post('/api/memories', (req, res) => {
  const parsed = z
    .object({
      category: z.string().min(1),
      content: z.string().min(2).max(4000),
      source: z.string().max(120).optional(),
      relevanceScore: z.number().min(0.1).max(1).optional(),
      confidence: z.number().min(0.1).max(1).optional(),
      confirmationStatus: z.enum(['confirmed', 'pending_confirmation']).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Category and content are required.' });
    return;
  }
  const result = saveMemory({
    category: parsed.data.category as MemoryCategory,
    content: parsed.data.content.trim(),
    source: parsed.data.source || 'Owner Manual Entry',
    relevanceScore: parsed.data.relevanceScore ?? 0.9,
    confidence: parsed.data.confidence ?? 0.95,
    confirmationStatus: parsed.data.confirmationStatus ?? 'confirmed',
  });
  logActivity({
    action: result.deduplicated ? 'Reinforced memory' : 'Saved memory',
    actor: 'Owner',
    toolUsed: 'Memory Store',
    approvalRequired: false,
    resultSummary: `[${result.memory.category}] ${result.memory.content.slice(0, 70)}`,
    status: 'Success',
  });
  res.status(201).json(result);
});

app.post('/api/memories/:id/confirm', (req, res) => {
  const updated = updateMemory(req.params.id, { confirmationStatus: 'confirmed', confidence: 0.98 });
  if (!updated) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  logActivity({
    action: 'Confirmed memory',
    actor: 'Owner',
    toolUsed: 'Memory Store',
    approvalRequired: false,
    resultSummary: `[${updated.category}] ${updated.content.slice(0, 70)}`,
    status: 'Success',
  });
  res.json({ memory: updated });
});

app.patch('/api/memories/:id', (req, res) => {
  const parsed = z
    .object({
      category: z.string().optional(),
      content: z.string().min(2).max(4000).optional(),
      relevanceScore: z.number().min(0.1).max(1).optional(),
      conflictWith: z.string().nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid memory update.' });
    return;
  }
  const updated = updateMemory(req.params.id, {
    ...parsed.data,
    category: parsed.data.category as MemoryCategory | undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  res.json({ memory: updated });
});

app.delete('/api/memories/:id', (req, res) => {
  const ok = deleteMemory(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Memory not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/memories/summarize', async (_req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(400).json({ error: 'GEMINI_API_KEY is required to summarize memories.' });
    return;
  }
  const memories = listMemories();
  if (memories.length === 0) {
    res.json({ summary: 'No persistent memories saved yet.' });
    return;
  }
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: `Organize and summarize these owner memories cleanly by theme, noting any conflicts or redundancies:\n\n${memories
        .map((m) => `- [${m.category}] ${m.content} (Relevance ${Math.round(m.relevanceScore * 100)}%)`)
        .join('\n')}`,
    });
    res.json({ summary: response.text || '' });
  } catch (err) {
    res.status(500).json({ error: formatGeminiError(err) });
  }
});

// ---- Digital Twin ----
app.get('/api/twin', (_req, res) => {
  res.json({ twin: getDigitalTwin() });
});

app.put('/api/twin', (req, res) => {
  const parsed = z
    .object({
      ownerName: z.string().min(1).max(80).optional(),
      roleTitle: z.string().min(1).max(120).optional(),
      communicationStyle: z.string().max(1000).optional(),
      workingStyle: z.string().max(1000).optional(),
      goals: z.array(z.string()).optional(),
      preferredWorkflows: z.array(z.string()).optional(),
      frequentTools: z.array(z.string()).optional(),
      decisionPrinciples: z.array(z.string()).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Digital Twin profile.' });
    return;
  }
  const twin = saveDigitalTwin(parsed.data);
  res.json({ twin });
});

app.post('/api/twin/brief', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(400).json({ error: 'GEMINI_API_KEY is required.' });
    return;
  }
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
  const twin = getDigitalTwin();
  const memories = listMemories().slice(0, 12);
  const projects = listProjects();
  const tasks = listTasks().filter((t) => t.status !== 'Completed' && t.status !== 'Cancelled');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Prepare an actionable Digital Twin ${topic ? `brief for: "${topic}"` : 'Next-Action & Priority Brief'} tailored strictly to the owner's saved profile, memories, projects, and open tasks.

Digital Twin:
${JSON.stringify(twin, null, 2)}

Memories:
${memories.map((m) => `- [${m.category}] ${m.content}`).join('\n')}

Active Projects:
${projects.map((p) => `- ${p.name} (${p.status}, ${p.progress}%): ${p.description}`).join('\n')}

Open Tasks:
${tasks.map((t) => `- [${t.status}] ${t.title} (${t.priority})`).join('\n') || 'None'}`,
      config: {
        systemInstruction:
          'You are MILO Digital Twin. Never impersonate the owner. Recommend concrete next actions, meeting prep, or workflow improvements grounded strictly in the provided data.',
      },
    });
    res.json({ brief: response.text || '' });
  } catch (err) {
    res.status(500).json({ error: formatGeminiError(err) });
  }
});

// ---- Tasks & Autonomous Agents ----
app.get('/api/tasks', (_req, res) => {
  res.json({ tasks: listTasks() });
});

app.post('/api/tasks', (req, res) => {
  const parsed = z
    .object({
      title: z.string().min(2).max(200),
      description: z.string().min(2).max(4000),
      priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional(),
      agentType: z
        .enum([
          'Research Agent',
          'Coding Agent',
          'Planning Agent',
          'Writing Agent',
          'Data Analysis Agent',
          'Scheduling Agent',
          'Personal Assistant Agent',
        ])
        .optional(),
      projectId: z.string().nullable().optional(),
      requiresApproval: z.boolean().optional(),
      permissionScope: z.string().max(120).optional(),
      maxRetries: z.number().int().min(0).max(5).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Task title and description are required.' });
    return;
  }
  const task = createTask(parsed.data);
  logActivity({
    action: `Task queued: ${task.title}`,
    actor: 'Owner',
    toolUsed: 'Task Queue',
    approvalRequired: task.requiresApproval,
    resultSummary: `Assigned to ${task.agentType}`,
    status: 'Info',
  });
  res.status(201).json({ task });
});

app.post('/api/tasks/:id/run', async (req, res) => {
  const parsed = z.object({ simulateFailureOnce: z.boolean().optional() }).safeParse(req.body || {});
  try {
    const task = await planAndExecuteTask(req.params.id, {
      simulateFailureOnce: parsed.success ? Boolean(parsed.data.simulateFailureOnce) : false,
    });
    res.json({ task });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to run task.' });
  }
});

app.post('/api/tasks/:id/approve', async (req, res) => {
  const existing = getTask(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  updateTask(req.params.id, { approvedAt: new Date().toISOString() });
  logActivity({
    action: `Approved task: ${existing.title}`,
    actor: 'Owner',
    toolUsed: 'Permission Guard',
    approvalRequired: true,
    resultSummary: 'Owner granted execution authorization',
    status: 'Success',
  });
  const task = await planAndExecuteTask(req.params.id);
  res.json({ task });
});

app.post('/api/tasks/:id/pause', (req, res) => {
  const updated = pauseTaskExecution(req.params.id);
  if (!updated) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  res.json({ task: updated });
});

app.post('/api/tasks/:id/resume', async (req, res) => {
  try {
    const task = await resumeTaskExecution(req.params.id);
    res.json({ task });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to resume task.' });
  }
});

app.post('/api/tasks/emergency-stop', (_req, res) => {
  const stopped = emergencyStopAllTasks();
  const revokedPerms = revokeAllScopedPermissions();
  logActivity({
    action: 'Owner Emergency Stop Triggered',
    actor: 'Owner',
    toolUsed: 'Safety Control Guard',
    approvalRequired: true,
    resultSummary: `Halted ${stopped.cancelledCount} active/queued task(s); revoked ${revokedPerms} permission grant(s).`,
    status: 'Info',
  });
  res.json({ ...stopped, revokedPermissions: revokedPerms });
});

app.post('/api/tasks/:id/cancel', (req, res) => {
  const updated = updateTask(req.params.id, { status: 'Cancelled', paused: false });
  if (!updated) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  logActivity({
    action: `Cancelled task: ${updated.title}`,
    actor: 'Owner',
    toolUsed: 'Task Queue',
    approvalRequired: false,
    resultSummary: 'Task cancelled by owner',
    status: 'Info',
  });
  res.json({ task: updated });
});

app.delete('/api/tasks/:id', (req, res) => {
  const ok = deleteTask(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  res.json({ ok: true });
});

// ---- Scoped Permissions ----
app.get('/api/permissions', (_req, res) => {
  res.json({ permissions: listScopedPermissions() });
});

app.post('/api/permissions', (req, res) => {
  const parsed = z
    .object({
      scope: z.string().min(2).max(120),
      tool: z.string().min(1).max(120),
      targetPattern: z.string().max(240).optional(),
      expiresInMinutes: z.number().int().min(1).max(43200).nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Scope and tool are required.' });
    return;
  }
  const permission = grantScopedPermission(parsed.data);
  logActivity({
    action: `Granted scoped permission: ${permission.scope}`,
    actor: 'Owner',
    toolUsed: permission.tool,
    approvalRequired: true,
    resultSummary: permission.expiresAt ? `Expires ${permission.expiresAt}` : 'Persistent until revoked',
    status: 'Success',
  });
  res.status(201).json({ permission });
});

app.delete('/api/permissions/:id', (req, res) => {
  const ok = revokeScopedPermission(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Permission not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/permissions/emergency-revoke', (_req, res) => {
  const count = revokeAllScopedPermissions();
  logActivity({
    action: 'Revoked all scoped permissions',
    actor: 'Owner',
    toolUsed: 'Permission Guard',
    approvalRequired: true,
    resultSummary: `Revoked ${count} active permission(s)`,
    status: 'Info',
  });
  res.json({ revokedCount: count });
});

// ---- Projects ----
app.get('/api/projects', (_req, res) => {
  res.json({ projects: listProjects() });
});

app.post('/api/projects', (req, res) => {
  const parsed = z
    .object({
      name: z.string().min(2).max(120),
      description: z.string().min(2).max(2000),
      status: z.enum(['Active', 'Paused', 'Completed']).optional(),
      progress: z.number().min(0).max(100).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Project name and description are required.' });
    return;
  }
  const project = createProject(parsed.data);
  res.status(201).json({ project });
});

app.patch('/api/projects/:id', (req, res) => {
  const parsed = z
    .object({
      name: z.string().min(2).max(120).optional(),
      description: z.string().min(2).max(2000).optional(),
      status: z.enum(['Active', 'Paused', 'Completed']).optional(),
      progress: z.number().min(0).max(100).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid project update.' });
    return;
  }
  const project = updateProject(req.params.id, parsed.data);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ project });
});

app.delete('/api/projects/:id', (req, res) => {
  const ok = deleteProject(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ ok: true });
});

// ---- Reminders ----
app.get('/api/reminders', (_req, res) => {
  res.json({ reminders: listReminders() });
});

app.post('/api/reminders', (req, res) => {
  const parsed = z
    .object({
      title: z.string().min(2).max(200),
      dueAt: z.string().min(4),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Title and due date are required.' });
    return;
  }
  const reminder = createReminder(parsed.data);
  res.status(201).json({ reminder });
});

app.patch('/api/reminders/:id', (req, res) => {
  const parsed = z.object({ status: z.enum(['Pending', 'Completed']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status.' });
    return;
  }
  const reminder = toggleReminder(req.params.id, parsed.data.status);
  if (!reminder) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  res.json({ reminder });
});

app.delete('/api/reminders/:id', (req, res) => {
  const ok = deleteReminder(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  res.json({ ok: true });
});

// ---- Dedicated Research Engine ----
app.post('/api/research', async (req, res) => {
  const parsed = z.object({ topic: z.string().min(3).max(1000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Research topic is required.' });
    return;
  }
  try {
    const result = await runDedicatedResearch(parsed.data.topic);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: formatGeminiError(err) });
  }
});

// ---- Voice STT & TTS ----
app.post('/api/voice/transcribe', async (req, res) => {
  const parsed = z
    .object({
      base64Audio: z.string().min(10),
      mimeType: z.string().min(3),
      languageHint: z.string().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Audio data is required.' });
    return;
  }
  try {
    const transcript = await transcribeAudioWithGemini(
      parsed.data.base64Audio,
      parsed.data.mimeType,
      parsed.data.languageHint
    );
    res.json({ transcript });
  } catch (err) {
    res.status(500).json({ error: formatGeminiError(err) });
  }
});

app.post('/api/voice/speak', async (req, res) => {
  const parsed = z
    .object({
      text: z.string().min(1).max(4000),
      voiceName: z.string().optional(),
      styleHint: z.string().max(120).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Text is required for speech synthesis.' });
    return;
  }
  try {
    const audio = await synthesizeSpeechWithGemini(
      parsed.data.text,
      parsed.data.voiceName,
      parsed.data.styleHint
    );
    res.json(audio);
  } catch (err) {
    res.status(500).json({ error: formatGeminiError(err) });
  }
});

// ---- Browser Control & Owner Permission Endpoints ----
app.get('/api/browser/status', (_req, res) => {
  res.json(getBrowserCapabilities());
});

app.get('/api/browser/sessions', (_req, res) => {
  res.json({ sessions: listBrowserSessions(30) });
});

app.post('/api/browser/request', (req, res) => {
  const stepSchema = z.object({
    type: z.enum(['goto', 'click', 'fill', 'extract', 'search', 'screenshot', 'download']),
    selector: z.string().max(400).optional(),
    value: z.string().max(2000).optional(),
    url: z.string().max(2000).optional(),
    description: z.string().max(300).optional(),
  });
  const parsed = z
    .object({
      url: z.string().min(4).max(2000),
      goal: z.string().min(2).max(1000),
      actions: z.array(stepSchema).max(15).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid URL and goal are required.' });
    return;
  }
  try {
    const session = requestBrowserPermission({
      url: parsed.data.url,
      goal: parsed.data.goal,
      actions: parsed.data.actions as BrowserActionStep[] | undefined,
    });
    res.status(201).json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid browser request.' });
  }
});

app.post('/api/browser/:id/allow', async (req, res) => {
  try {
    const session = await executeApprovedBrowserSession(req.params.id);
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Browser execution failed.' });
  }
});

app.post('/api/browser/:id/deny', (req, res) => {
  const session = denyBrowserSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Browser session not found.' });
    return;
  }
  res.json({ session });
});

// ---- Sandboxed Project Workspace Files ----
app.get('/api/workspace/files', (_req, res) => {
  res.json({ files: listWorkspaceFiles() });
});

app.get('/api/workspace/file', (req, res) => {
  const filePath = typeof req.query.path === 'string' ? req.query.path : '';
  if (!filePath) {
    res.status(400).json({ error: 'File path query parameter is required.' });
    return;
  }
  try {
    res.json({ file: readWorkspaceFile(filePath) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to read file.' });
  }
});

app.get('/api/workspace/download', (req, res) => {
  const filePath = typeof req.query.path === 'string' ? req.query.path : '';
  if (!filePath) {
    res.status(400).json({ error: 'File path query parameter is required.' });
    return;
  }
  try {
    const resolved = resolveSafeWorkspacePath(filePath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.status(404).json({ error: 'Workspace file not found.' });
      return;
    }
    res.download(resolved, path.basename(resolved));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to download file.' });
  }
});

app.post('/api/workspace/files', (req, res) => {
  const parsed = z
    .object({
      relativePath: z.string().min(1).max(300),
      content: z.string().max(250000),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid relativePath and content are required.' });
    return;
  }
  try {
    const file = writeWorkspaceFile(parsed.data.relativePath, parsed.data.content);
    logActivity({
      action: `Saved workspace file: ${file.relativePath}`,
      actor: 'Workspace Tool',
      toolUsed: 'Sandboxed File Manager',
      approvalRequired: false,
      resultSummary: `${file.size} bytes verified=${file.verified}`,
      status: 'Success',
    });
    res.status(201).json({ file });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save file.' });
  }
});

app.delete('/api/workspace/file', (req, res) => {
  const filePath = typeof req.query.path === 'string' ? req.query.path : '';
  if (!filePath) {
    res.status(400).json({ error: 'File path query parameter is required.' });
    return;
  }
  try {
    const ok = deleteWorkspaceFile(filePath);
    if (!ok) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete file.' });
  }
});

// ---- Integrations ----
app.get('/api/integrations', (_req, res) => {
  res.json({ integrations: listIntegrations() });
});

app.post('/api/integrations/:id/connect-github', async (req, res) => {
  const parsed = z.object({ token: z.string().min(10).optional() }).safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid token format.' });
    return;
  }
  const tokenToUse = parsed.data.token || process.env.GITHUB_TOKEN?.trim();
  if (!tokenToUse) {
    res.status(400).json({ error: 'Provide a GitHub Personal Access Token or set GITHUB_TOKEN on the server.' });
    return;
  }
  try {
    const ghRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${tokenToUse}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'MILO-Personal-AI',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!ghRes.ok) {
      const updated = updateIntegrationStatus(req.params.id, {
        status: 'error',
        errorMessage: `GitHub verification failed (HTTP ${ghRes.status}).`,
      });
      res.status(401).json({ error: `GitHub rejected token (HTTP ${ghRes.status}).`, integration: updated });
      return;
    }
    const user = (await ghRes.json()) as { login?: string };
    const updated = updateIntegrationStatus(req.params.id, {
      status: 'connected',
      accountLabel: `@${user.login || 'github-user'}`,
      lastSynced: new Date().toISOString(),
      errorMessage: null,
      secretToken: tokenToUse,
    });
    logActivity({
      action: `Connected GitHub integration (@${user.login || 'user'})`,
      actor: 'Owner',
      toolUsed: 'GitHub REST API',
      approvalRequired: true,
      resultSummary: 'Verified live GitHub account',
      status: 'Success',
    });
    res.json({ integration: updated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'GitHub connection error.' });
  }
});

app.post('/api/integrations/:id/disconnect', (req, res) => {
  const updated = updateIntegrationStatus(req.params.id, {
    status: 'disconnected',
    accountLabel: null,
    lastSynced: null,
    errorMessage: null,
    secretToken: null,
  });
  if (!updated) {
    res.status(404).json({ error: 'Integration not found.' });
    return;
  }
  logActivity({
    action: `Disconnected ${updated.name}`,
    actor: 'Owner',
    toolUsed: 'Integration Manager',
    approvalRequired: false,
    resultSummary: 'Credentials cleared and disconnected',
    status: 'Info',
  });
  res.json({ integration: updated });
});

app.post('/api/integrations/google-sync', (req, res) => {
  const parsed = z
    .object({
      connected: z.boolean(),
      accountLabel: z.string().max(120).nullable().optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Google sync status payload.' });
    return;
  }
  const targetIds = ['int_gmail', 'int_gdrive', 'int_contacts'];
  const updatedList = targetIds
    .map((id) =>
      updateIntegrationStatus(id, {
        status: parsed.data.connected ? 'connected' : 'disconnected',
        accountLabel: parsed.data.connected ? parsed.data.accountLabel || 'Google Account' : null,
        lastSynced: parsed.data.connected ? new Date().toISOString() : null,
        errorMessage: null,
        secretToken: null,
      })
    )
    .filter(Boolean);
  res.json({ integrations: updatedList });
});

// ---- Activity, Usage, Settings, Export ----
app.get('/api/activity', (_req, res) => {
  res.json({ activity: listActivity(150) });
});

app.get('/api/usage', (_req, res) => {
  res.json({ usage: listUsage(150) });
});

app.get('/api/settings', (_req, res) => {
  res.json({ settings: getSettings() });
});

app.put('/api/settings', (req, res) => {
  const settings = saveSettings(req.body || {});
  res.json({ settings });
});

app.get('/api/export', (_req, res) => {
  res.json(exportAllOwnerData());
});

// ---- Vite Dev Middleware / Production Static ----
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MILO server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
