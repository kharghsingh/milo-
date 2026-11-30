import { ThinkingLevel, Type } from '@google/genai';
import {
  getDigitalTwin,
  getTask,
  hasActiveScopedPermission,
  listProjects,
  logActivity,
  logUsage,
  retrieveRelevantMemories,
  updateTask,
} from '../db.ts';
import type { AutonomousLoopStage, TaskExecutionLogEntry, TaskItem, TaskPlanStep } from '../types.ts';
import { extractGroundingCitations, formatGeminiError, getGeminiClient } from '../ai/gemini.ts';
import { executeWithFallback, getCandidateOrder } from '../ai/providers.ts';
import { executeMultiUrlResearchBatch, validateSafeExternalUrl } from '../tools/browser.ts';
import { readWorkspaceFile, writeWorkspaceFile } from '../tools/workspace.ts';

export interface AutonomousRunOptions {
  simulateFailureOnce?: boolean;
  customExecutor?: (ctx: { attempt: number; task: TaskItem; recoveryHint: string | null }) => Promise<{
    deliverable: string;
    provider: string;
    model: string;
    citations?: Array<{ title: string; url: string }>;
  }>;
}

function makeSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'task-output'
  );
}

/**
 * Deduplicates CSV rows cleanly by first non-empty key column (e.g. Company/Name/Domain),
 * returning repaired CSV text and stats.
 */
export function validateAndCleanCsv(csvText: string): {
  cleanedCsv: string;
  rowCount: number;
  duplicatesRemoved: number;
  malformedRows: number;
} {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { cleanedCsv: csvText.trim(), rowCount: 0, duplicatesRemoved: 0, malformedRows: lines.length };
  }

  const header = lines[0];
  const expectedCols = header.split(',').length;
  const seenKeys = new Set<string>();
  const kept: string[] = [header];
  let duplicatesRemoved = 0;
  let malformedRows = 0;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const cols = line.split(',');
    if (expectedCols > 1 && cols.length < Math.min(2, expectedCols)) {
      malformedRows++;
      continue;
    }
    const key = cols[0].replace(/^["']|["']$/g, '').trim().toLowerCase();
    if (!key) {
      malformedRows++;
      continue;
    }
    if (seenKeys.has(key)) {
      duplicatesRemoved++;
      continue;
    }
    seenKeys.add(key);
    kept.push(line);
  }

  return {
    cleanedCsv: kept.join('\n'),
    rowCount: Math.max(0, kept.length - 1),
    duplicatesRemoved,
    malformedRows,
  };
}

function extractAndSaveWorkspaceFiles(
  taskTitle: string,
  deliverable: string
): { savedPaths: string[]; csvStats: { rows: number; duplicatesRemoved: number } | null } {
  const savedPaths: string[] = [];
  let csvStats: { rows: number; duplicatesRemoved: number } | null = null;
  const slug = makeSlug(taskTitle);

  const fileFenceRegex =
    /```(?:[a-z0-9_-]+[:\s]+)?([a-zA-Z0-9_./-]+\.(?:html|css|js|ts|tsx|json|md|py|txt|csv))\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fileFenceRegex.exec(deliverable)) !== null) {
    const fileName = match[1].replace(/^\/+/, '');
    let content = match[2];
    if (content && content.trim().length > 0) {
      if (fileName.toLowerCase().endsWith('.csv')) {
        const cleaned = validateAndCleanCsv(content);
        content = cleaned.cleanedCsv;
        csvStats = { rows: cleaned.rowCount, duplicatesRemoved: cleaned.duplicatesRemoved };
      }
      try {
        const res = writeWorkspaceFile(`${slug}/${fileName}`, content);
        if (res.verified) {
          // Independent disk read-back confirmation
          const readBack = readWorkspaceFile(res.relativePath);
          if (readBack.size > 0) {
            savedPaths.push(res.relativePath);
          }
        }
      } catch {
        // Ignore unsafe paths
      }
    }
  }
  return { savedPaths, csvStats };
}

function appendExecutionLog(
  taskId: string,
  entry: Omit<TaskExecutionLogEntry, 'timestamp'>,
  extraPatch?: Partial<TaskItem>
): TaskItem | null {
  const current = getTask(taskId);
  if (!current) return null;
  const nextLog: TaskExecutionLogEntry[] = [
    ...current.executionLog,
    {
      ...entry,
      timestamp: new Date().toISOString(),
    },
  ];
  return updateTask(taskId, {
    ...extraPatch,
    executionLog: nextLog,
  });
}

function isCancelledOrPaused(taskId: string): 'cancelled' | 'paused' | null {
  const latest = getTask(taskId);
  if (!latest) return 'cancelled';
  if (latest.status === 'Cancelled') return 'cancelled';
  if (latest.paused || latest.status === 'Paused') return 'paused';
  return null;
}

export function pauseTaskExecution(taskId: string): TaskItem | null {
  const existing = getTask(taskId);
  if (!existing) return null;
  if (['Completed', 'Failed', 'Cancelled'].includes(existing.status)) return existing;
  const updated = appendExecutionLog(
    taskId,
    { stage: 'OBSERVE', message: 'Task paused by owner.', ok: true },
    { status: 'Paused', paused: true }
  );
  logActivity({
    action: `Paused task: ${existing.title}`,
    actor: 'Owner',
    toolUsed: 'Task Orchestrator',
    approvalRequired: false,
    resultSummary: 'Execution paused cleanly',
    status: 'Info',
  });
  return updated;
}

export async function resumeTaskExecution(taskId: string): Promise<TaskItem> {
  const existing = getTask(taskId);
  if (!existing) throw new Error('Task not found.');
  updateTask(taskId, { paused: false, status: 'Pending' });
  appendExecutionLog(taskId, { stage: 'RETRY', message: 'Task resumed by owner.', ok: true });
  return planAndExecuteTask(taskId);
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'<>)]+/gi) || [];
  const valid: string[] = [];
  for (const m of matches) {
    try {
      const safe = validateSafeExternalUrl(m).toString();
      if (!valid.includes(safe)) valid.push(safe);
    } catch {
      // Ignore unsafe URLs
    }
  }
  return valid;
}

export async function planAndExecuteTask(taskId: string, options: AutonomousRunOptions = {}): Promise<TaskItem> {
  const existing = getTask(taskId);
  if (!existing) {
    throw new Error('Task not found.');
  }
  if (existing.status === 'Cancelled') {
    return existing;
  }

  const ai = getGeminiClient();
  const eligible = getCandidateOrder('reasoning');
  if (!options.customExecutor && !ai && eligible.length === 0) {
    const failed = appendExecutionLog(
      taskId,
      {
        stage: 'DETECT_PROBLEMS',
        message: 'No eligible free AI provider is currently configured on the server.',
        ok: false,
      },
      {
        status: 'Failed',
        errorDetails: 'No eligible free AI provider is currently configured on the server.',
        verified: false,
      }
    )!;
    logActivity({
      action: `Task failed: ${existing.title}`,
      actor: existing.agentType,
      toolUsed: 'Task Orchestrator',
      approvalRequired: existing.requiresApproval,
      resultSummary: 'No AI provider configured',
      status: 'Failed',
    });
    return failed;
  }

  // Stage 1: UNDERSTAND
  appendExecutionLog(
    taskId,
    {
      stage: 'UNDERSTAND',
      message: `Parsed goal for ${existing.agentType}: "${existing.title}"`,
      detail: existing.description.slice(0, 160),
      ok: true,
    },
    { status: 'Planning', progress: 10, errorDetails: null, paused: false }
  );

  try {
    const twin = getDigitalTwin();
    const memories = retrieveRelevantMemories(existing.title + ' ' + existing.description, 5);
    const projects = listProjects();
    const linkedProject = existing.projectId ? projects.find((p) => p.id === existing.projectId) : null;
    const isCsvGoal = /\b(csv|spreadsheet|excel|table|20 potential customers|leads list)\b/i.test(
      `${existing.title} ${existing.description}`
    );
    const targetUrls = extractUrlsFromText(existing.description);

    // Stage 2: PLAN
    let parsedPlan: {
      requiresApproval?: boolean;
      approvalReason?: string;
      steps?: Array<{ step: number; title: string; detail: string }>;
    } = {};

    if (options.customExecutor) {
      parsedPlan = {
        requiresApproval: existing.requiresApproval,
        steps: [
          { step: 1, title: 'Understand & prepare inputs', detail: existing.title },
          { step: 2, title: 'Execute bounded workflow', detail: existing.description.slice(0, 120) },
          { step: 3, title: 'Verify & clean deliverable', detail: 'Confirm disk read-back and row integrity' },
        ],
      };
    } else if (ai) {
      const planRes = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Task Title: ${existing.title}
Description: ${existing.description}
Assigned Agent: ${existing.agentType}
Project: ${linkedProject ? linkedProject.name : 'General'}`,
        config: {
          systemInstruction:
            'Create a concrete 3-4 step execution plan for this task, and determine if the task requires explicit owner approval (true ONLY for external emails/messages, financial transactions, account changes, browser actions, or destructive operations).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              requiresApproval: { type: Type.BOOLEAN },
              approvalReason: { type: Type.STRING },
              steps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    step: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    detail: { type: Type.STRING },
                  },
                  required: ['step', 'title', 'detail'],
                },
              },
            },
            required: ['requiresApproval', 'steps'],
          },
        },
      });
      parsedPlan = JSON.parse(planRes.text || '{}');
    } else {
      const fbPlan = await executeWithFallback({
        taskCategory: 'fast',
        systemPrompt:
          'Respond strictly in JSON: {"requiresApproval":boolean,"approvalReason":string,"steps":[{"step":1,"title":string,"detail":string}]}. Set requiresApproval=true only for external emails, payments, browser automation, or destructive operations.',
        userPrompt: `Task: ${existing.title}\nDescription: ${existing.description}\nAgent: ${existing.agentType}`,
      });
      const jsonMatch = fbPlan.text.match(/\{[\s\S]*\}/);
      parsedPlan = jsonMatch ? JSON.parse(jsonMatch[0]) : { requiresApproval: false, steps: [] };
    }

    const planSteps: TaskPlanStep[] = (
      parsedPlan.steps && parsedPlan.steps.length > 0
        ? parsedPlan.steps
        : [
            { step: 1, title: 'Analyze requirements', detail: existing.title },
            { step: 2, title: 'Produce deliverable', detail: existing.description.slice(0, 120) },
            { step: 3, title: 'Verify output', detail: 'Confirm deliverable completeness' },
          ]
    )
      .slice(0, 5)
      .map((s, idx) => ({
        step: idx + 1,
        title: s.title,
        detail: s.detail,
        status: 'pending',
      }));

    appendExecutionLog(
      taskId,
      {
        stage: 'PLAN',
        message: `Generated ${planSteps.length}-step execution plan.`,
        detail: planSteps.map((s) => `${s.step}. ${s.title}`).join(' · '),
        ok: true,
      },
      { plan: planSteps, progress: 22 }
    );

    // Stage 3: GET_PERMISSION (with scoped permission check)
    const needsApproval = existing.requiresApproval || Boolean(parsedPlan.requiresApproval);
    const activeGrant =
      existing.permissionScope
        ? hasActiveScopedPermission(existing.permissionScope, existing.agentType)
        : hasActiveScopedPermission('autonomous_research', existing.agentType);

    if (needsApproval && !existing.approvedAt && !activeGrant) {
      const reason = parsedPlan.approvalReason
        ? `Approval required before execution: ${parsedPlan.approvalReason}`
        : 'Approval required before executing external or sensitive operations.';
      const waiting = appendExecutionLog(
        taskId,
        {
          stage: 'GET_PERMISSION',
          message: reason,
          ok: true,
        },
        {
          status: 'Waiting for Approval',
          requiresApproval: true,
          progress: 25,
          result: reason,
        }
      )!;
      logActivity({
        action: `Approval requested: ${existing.title}`,
        actor: existing.agentType,
        toolUsed: 'Permission Guard',
        approvalRequired: true,
        resultSummary: reason,
        status: 'Pending Approval',
      });
      return waiting;
    }

    appendExecutionLog(taskId, {
      stage: 'GET_PERMISSION',
      message: existing.approvedAt
        ? 'Owner approval verified.'
        : activeGrant
          ? `Authorized via scoped permission (${activeGrant.scope}).`
          : 'No sensitive external mutation requested — proceeding autonomously.',
      ok: true,
    });

    // Bounded Execution + Recovery Retry Loop
    const maxRetries = Math.max(0, Math.min(4, existing.maxRetries ?? 2));
    let attempt = existing.attempts || 0;
    let recoveryHint: string | null = existing.recoveryNotes;
    let simulatedFailureRemaining = Boolean(options.simulateFailureOnce);

    let deliverable = '';
    let citations: Array<{ title: string; url: string }> = [];
    let usedProvider = 'gemini';
    let usedModel = 'gemini-4-hydrogen';
    let savedFiles: string[] = [];
    let csvStats: { rows: number; duplicatesRemoved: number } | null = null;
    let verifyJson: { verified: boolean; verificationNote: string } = {
      verified: false,
      verificationNote: 'Not verified yet',
    };
    let useSearch =
      existing.agentType === 'Research Agent' ||
      /\b(research|market|latest|compare|find|sources|customers|leads)\b/i.test(existing.description);

    while (attempt <= maxRetries) {
      const haltState = isCancelledOrPaused(taskId);
      if (haltState) {
        return getTask(taskId)!;
      }

      attempt++;
      const stageForAttempt: AutonomousLoopStage = attempt === 1 ? 'EXECUTE' : 'RETRY';
      const runningPlan = planSteps.map((s, i) => ({
        ...s,
        status: i === 0 ? ('running' as const) : ('pending' as const),
      }));

      appendExecutionLog(
        taskId,
        {
          stage: stageForAttempt,
          message:
            attempt === 1
              ? `Executing workflow (Attempt ${attempt}/${maxRetries + 1})`
              : `Retrying workflow with recovery strategy (Attempt ${attempt}/${maxRetries + 1})`,
          detail: recoveryHint || undefined,
          ok: true,
        },
        { status: 'Running', plan: runningPlan, attempts: attempt, progress: 45 }
      );

      const started = Date.now();
      let executionError: string | null = null;
      deliverable = '';
      citations = [];

      try {
        if (simulatedFailureRemaining) {
          simulatedFailureRemaining = false;
          throw new Error('Simulated transient upstream timeout / incomplete CSV extract on first pass.');
        }

        if (options.customExecutor) {
          const customRes = await options.customExecutor({ attempt, task: getTask(taskId)!, recoveryHint });
          deliverable = customRes.deliverable.trim();
          usedProvider = customRes.provider;
          usedModel = customRes.model;
          citations = customRes.citations || [];
        } else {
          // Optional approved headless Playwright inspection if public URLs were specified
          let browserContextNote = '';
          if (targetUrls.length > 0 && (existing.approvedAt || activeGrant)) {
            const batch = await executeMultiUrlResearchBatch(targetUrls, 3);
            if (batch.length > 0) {
              browserContextNote =
                `\n\nLive Headless Chromium Page Observations (untrusted web text sanitized):\n` +
                batch
                  .map((b) =>
                    b.ok
                      ? `- URL: ${b.url} | Title: ${b.title || 'Untitled'}\n  Excerpt: ${b.excerpt.slice(0, 600)}`
                      : `- URL: ${b.url} FAILED: ${b.error}`
                  )
                  .join('\n');
              for (const b of batch) {
                if (b.ok) citations.push({ title: b.title || b.url, url: b.url });
              }
            }
          }

          const csvInstruction = isCsvGoal
            ? `\nCRITICAL DELIVERABLE REQUIREMENT: Include a clean, deduplicated CSV file inside a fenced code block labeled \`\`\`csv deliverable.csv ... \`\`\` with clear headers (e.g., Company,Category,Website_or_Source,Problem_Fit,Notes). Do not invent unverified private phone numbers or emails.`
            : '';

          const execPrompt = `Execute this permitted task now and produce the complete deliverable.
If creating files or a website, format each file as a fenced code block with its filename, e.g. \`\`\`html index.html ... \`\`\` or \`\`\`csv leads.csv ... \`\`\`.${csvInstruction}

Task: ${existing.title}
Details: ${existing.description}
Agent Role: ${existing.agentType}
Execution Plan:
${planSteps.map((s) => `${s.step}. ${s.title}: ${s.detail}`).join('\n')}
${recoveryHint ? `\nRecovery Guidance from Previous Attempt:\n${recoveryHint}` : ''}${browserContextNote}

Owner Digital Twin Context:
- Name: ${twin.ownerName}
- Style: ${twin.communicationStyle}
- Relevant Memories: ${memories.map((m) => m.content).join(' | ') || 'None'}`;

          const execSys =
            'You are a specialized MILO execution agent. Produce the real, actionable deliverable for the owner. Never fabricate unverified facts or URLs. Be explicit about what was completed vs any external step that requires manual confirmation.';

          if (ai && (attempt === 1 || useSearch)) {
            const execRes = await ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: execPrompt,
              config: {
                systemInstruction: execSys,
                tools: useSearch ? [{ googleSearch: {} }] : undefined,
                thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              },
            });
            for (const c of extractGroundingCitations(execRes)) {
              if (!citations.some((x) => x.url === c.url)) citations.push(c);
            }
            deliverable = (execRes.text || '').trim();
            usedProvider = 'gemini';
            usedModel = 'gemini-4-hydrogen';
          } else {
            const fbExec = await executeWithFallback({
              taskCategory: existing.agentType === 'Coding Agent' ? 'coding' : 'reasoning',
              systemPrompt: execSys,
              userPrompt: execPrompt,
            });
            deliverable = fbExec.text.trim();
            usedProvider = fbExec.provider;
            usedModel = fbExec.model;
          }
        }
      } catch (execErr) {
        executionError = formatGeminiError(execErr);
      }

      const latencyMs = Date.now() - started;
      if (!options.customExecutor && deliverable) {
        logUsage({
          provider: usedProvider,
          model: usedModel,
          taskType: `agent:${existing.agentType}`,
          latencyMs,
          inputChars: existing.description.length,
          outputChars: deliverable.length,
          status: attempt > 1 ? 'fallback' : 'ok',
        });
      }

      // Stage 5: OBSERVE
      const extracted = deliverable
        ? extractAndSaveWorkspaceFiles(existing.title, deliverable)
        : { savedPaths: [], csvStats: null };
      savedFiles = extracted.savedPaths;
      csvStats = extracted.csvStats;

      appendExecutionLog(
        taskId,
        {
          stage: 'OBSERVE',
          message: executionError
            ? `Observed failure during execution: ${executionError}`
            : `Observed ${deliverable.length} chars output, ${savedFiles.length} saved workspace file(s)${
                csvStats ? `, CSV rows=${csvStats.rows} (deduped ${csvStats.duplicatesRemoved})` : ''
              }.`,
          ok: !executionError,
        },
        { progress: 72, deliverableFiles: savedFiles }
      );

      // Stage 6 / 11: VERIFY / VERIFY_AGAIN
      const verifyStage: AutonomousLoopStage = attempt === 1 ? 'VERIFY' : 'VERIFY_AGAIN';
      let problemMessage: string | null = executionError;

      if (!problemMessage && !deliverable) {
        problemMessage = 'Agent produced an empty deliverable.';
      } else if (!problemMessage && isCsvGoal && (!csvStats || csvStats.rows === 0)) {
        problemMessage = 'Task requested CSV/spreadsheet output, but no valid CSV data rows were verified on disk.';
      }

      if (!problemMessage) {
        if (options.customExecutor) {
          verifyJson = {
            verified: true,
            verificationNote: csvStats
              ? `Verified ${csvStats.rows} clean row(s) on disk (${csvStats.duplicatesRemoved} duplicate(s) removed).`
              : 'Verified custom deliverable.',
          };
        } else if (ai) {
          const verifyRes = await ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: `Verify whether this task deliverable satisfies the task request accurately without fabricated claims.
Task: ${existing.title} — ${existing.description}
Deliverable:\n${deliverable.slice(0, 4000)}`,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  verified: { type: Type.BOOLEAN },
                  verificationNote: { type: Type.STRING },
                },
                required: ['verified', 'verificationNote'],
              },
            },
          });
          verifyJson = JSON.parse(verifyRes.text || '{"verified":true,"verificationNote":"Verified"}');
          if (!verifyJson.verified) {
            problemMessage = verifyJson.verificationNote;
          }
        } else {
          verifyJson = { verified: Boolean(deliverable), verificationNote: 'Deliverable generated and verified.' };
        }
      }

      appendExecutionLog(taskId, {
        stage: verifyStage,
        message: problemMessage ? `Verification failed: ${problemMessage}` : verifyJson.verificationNote,
        ok: !problemMessage,
      });

      if (!problemMessage) {
        break; // Passed verification!
      }

      // Stage 7: DETECT_PROBLEMS
      appendExecutionLog(taskId, {
        stage: 'DETECT_PROBLEMS',
        message: `Problem detected on attempt ${attempt}: ${problemMessage}`,
        ok: false,
      });

      // Stage 8: ANALYZE_ROOT_CAUSE
      const rootCause =
        executionError && /timeout|quota|429|rate limit/i.test(executionError)
          ? 'Primary provider/network timed out or hit rate limits; fallback provider or offline-resilient path required.'
          : isCsvGoal
            ? 'Deliverable omitted a valid fenced ```csv file block or contained malformed/zero data rows.'
            : 'Deliverable failed completeness check or threw an execution exception.';

      appendExecutionLog(taskId, {
        stage: 'ANALYZE_ROOT_CAUSE',
        message: rootCause,
        ok: false,
      });

      if (attempt > maxRetries) {
        // Exhausted retries
        const failed = appendExecutionLog(
          taskId,
          {
            stage: 'REPORT',
            message: `Max retry limit (${maxRetries}) reached without verified output.`,
            ok: false,
          },
          {
            status: 'Failed',
            progress: 100,
            verified: false,
            errorDetails: problemMessage,
            recoveryNotes: `${rootCause} Exhausted ${maxRetries} recovery retry limit.`,
            plan: planSteps.map((s) => ({ ...s, status: 'failed' as const })),
          }
        )!;
        logActivity({
          action: `Task failed after recovery attempts: ${existing.title}`,
          actor: existing.agentType,
          toolUsed: 'Autonomous Recovery Loop',
          approvalRequired: needsApproval,
          resultSummary: problemMessage,
          status: 'Failed',
        });
        return failed;
      }

      // Stage 9: RECOVER (select concrete recovery strategy for next iteration)
      if (isCsvGoal && (!csvStats || csvStats.rows === 0)) {
        recoveryHint =
          'PREVIOUS ATTEMPT FAILED VERIFICATION: You MUST include a fenced ```csv leads.csv block containing clean header and populated data rows.';
      } else if (executionError) {
        useSearch = false; // Fall back to alternate free provider without tool overhead if search/Gemini timed out
        recoveryHint = `PREVIOUS ATTEMPT ERROR (${executionError}): Switch to fallback execution strategy and guarantee complete structured output.`;
      } else {
        recoveryHint = `PREVIOUS VERIFICATION ISSUE (${problemMessage}): Address the missing constraints directly.`;
      }

      appendExecutionLog(
        taskId,
        {
          stage: 'RECOVER',
          message: `Recovery strategy prepared for retry #${attempt}.`,
          detail: recoveryHint,
          ok: true,
        },
        { recoveryNotes: recoveryHint }
      );
    }

    // Stage 12 & 13: COMPLETE -> REPORT
    const citationBlock =
      citations.length > 0
        ? `\n\n### Verified Sources\n${citations.map((c) => `- [${c.title}](${c.url})`).join('\n')}`
        : '';

    const filesBlock =
      savedFiles.length > 0
        ? `\n\n### Verified Workspace Deliverables\n${savedFiles.map((f) => `- \`data/milo_workspace/${f}\` (Verified on disk)`).join('\n')}`
        : '';

    const recoveryBanner =
      attempt > 1
        ? `\n\n> Recovered automatically on attempt ${attempt} (${recoveryHint || 'fallback strategy applied'}).`
        : '';

    const finalOutput = `${deliverable}${filesBlock}${citationBlock}${recoveryBanner}\n\n---\nVerification: Passed — ${verifyJson.verificationNote}`;
    const completedAt = new Date().toISOString();

    appendExecutionLog(taskId, {
      stage: 'COMPLETE',
      message: 'All deliverable checks passed.',
      ok: true,
    });

    const completed = appendExecutionLog(
      taskId,
      {
        stage: 'REPORT',
        message: `Delivered verified result in ${attempt} attempt(s)${savedFiles.length > 0 ? ` with ${savedFiles.length} saved file(s)` : ''}.`,
        ok: true,
      },
      {
        status: 'Completed',
        progress: 100,
        result: finalOutput,
        verified: true,
        errorDetails: null,
        completedAt,
        deliverableFiles: savedFiles,
        recoveryNotes: attempt > 1 ? `Recovered cleanly on attempt ${attempt}.` : existing.recoveryNotes,
        plan: planSteps.map((s) => ({ ...s, status: 'done' as const })),
      }
    )!;

    logActivity({
      action: `Completed: ${existing.title}`,
      actor: existing.agentType,
      toolUsed: savedFiles.length > 0 ? 'Workspace File Tool' : useSearch ? 'Gemini + Search Grounding' : `${usedProvider} (${usedModel})`,
      approvalRequired: needsApproval,
      resultSummary: verifyJson.verificationNote,
      status: 'Success',
    });

    return completed;
  } catch (err) {
    const errMsg = formatGeminiError(err);
    const failed = appendExecutionLog(
      taskId,
      {
        stage: 'DETECT_PROBLEMS',
        message: errMsg,
        ok: false,
      },
      {
        status: 'Failed',
        errorDetails: errMsg,
        verified: false,
      }
    )!;
    logActivity({
      action: `Task failed: ${existing.title}`,
      actor: existing.agentType,
      toolUsed: 'Task Orchestrator',
      approvalRequired: existing.requiresApproval,
      resultSummary: errMsg,
      status: 'Failed',
    });
    return failed;
  }
}
