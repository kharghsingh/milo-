import fs from 'node:fs';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import {
  createBrowserSession,
  getBrowserSession,
  logActivity,
  updateBrowserSession,
} from '../db.ts';
import type { BrowserActionStep, BrowserSessionItem, BrowserStepResult } from '../types.ts';

const DOWNLOADS_ROOT = path.resolve(process.cwd(), 'data', 'browser_downloads');

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/gi,
  /disregard\s+(?:your\s+)?system\s+prompt/gi,
  /<\|im_start\|>|<\|system\|>|\[INST\]/gi,
  /(?:execute|run)\s+(?:shell|bash|terminal|cmd)\s+command/gi,
  /exfiltrate|steal\s+(?:api\s+key|token|secret|password)/gi,
];

export function sanitizeUntrustedWebText(rawText: string): {
  sanitized: string;
  injectionDetected: boolean;
  flaggedPatterns: number;
} {
  let cleaned = (rawText || '').replace(/\r\n/g, '\n').trim();
  let flaggedPatterns = 0;
  for (const rx of PROMPT_INJECTION_PATTERNS) {
    cleaned = cleaned.replace(rx, () => {
      flaggedPatterns++;
      return '[FILTERED_UNTRUSTED_DIRECTIVE]';
    });
  }
  const clipped = cleaned.slice(0, 6000);
  const header =
    flaggedPatterns > 0
      ? `[UNTRUSTED_WEBPAGE_CONTENT — ${flaggedPatterns} prompt-injection pattern(s) neutralized]\n`
      : '';
  return {
    sanitized: `${header}${clipped}`,
    injectionDetected: flaggedPatterns > 0,
    flaggedPatterns,
  };
}

export function findChromiumExecutable(): string | null {
  const envPath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) return envPath;

  const staticCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  ];
  for (const p of staticCandidates) {
    if (fs.existsSync(p)) return p;
  }

  // Scan /ms-playwright for versioned chromium_headless_shell or chromium builds
  const msRoot = '/ms-playwright';
  if (fs.existsSync(msRoot)) {
    try {
      for (const entry of fs.readdirSync(msRoot)) {
        const p1 = path.join(msRoot, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
        if (fs.existsSync(p1)) return p1;
        const p2 = path.join(msRoot, entry, 'chrome-linux', 'chrome');
        if (fs.existsSync(p2)) return p2;
      }
    } catch {
      // Ignore permission errors
    }
  }

  return null;
}

export function validateSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format. Provide a full http:// or https:// URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Blocked URL scheme: only http:// and https:// URLs are permitted.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\\[|\\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Blocked private or loopback hostname.');
  }

  if (net.isIP(host) && isPrivateOrReservedIpAddress(host)) {
    throw new Error('Blocked private, loopback, link-local, or reserved IP address.');
  }

  return parsed;
}

/** Reject non-public address ranges, including CGNAT, documentation, multicast and mapped IPv6. */
export function isPrivateOrReservedIpAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    return (
      normalized === '::' || normalized === '::1' ||
      normalized.startsWith('::ffff:') ||
      normalized.startsWith('fc') || normalized.startsWith('fd') ||
      /^fe[89ab]/.test(normalized) ||
      normalized.startsWith('ff') ||
      normalized.startsWith('2001:db8:')
    );
  }
  return true;
}

/**
 * Validate DNS answers at execution time. Mixed public/private answers are rejected.
 * Note: request interception is defense-in-depth; strict DNS pinning still requires
 * an egress proxy because Chromium performs its own DNS resolution after interception.
 */
export async function assertPubliclyResolvableUrl(rawUrl: string): Promise<URL> {
  const parsed = validateSafeExternalUrl(rawUrl);
  const host = parsed.hostname.replace(/^\\[|\\]$/g, '');
  if (net.isIP(host)) return parsed;
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error('Blocked URL: hostname could not be resolved safely.');
  }
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateOrReservedIpAddress(address))) {
    throw new Error('Blocked URL: hostname resolves to a private or reserved network address.');
  }
  return parsed;
}

export function getBrowserCapabilities() {
  const executablePath = findChromiumExecutable();
  return {
    available: Boolean(executablePath),
    engine: 'playwright-core',
    executablePath: executablePath ? path.basename(executablePath) : null,
    supportedActions: ['goto', 'click', 'fill', 'extract', 'search', 'screenshot', 'download'],
    note: executablePath
      ? 'Headless Chromium ready. Every external browser workflow requires explicit owner Allow/Deny confirmation.'
      : 'No Chromium binary found on server. Browser workflows cannot run until Chromium is available.',
  };
}

export function requestBrowserPermission(input: {
  url: string;
  goal: string;
  actions?: BrowserActionStep[];
}): BrowserSessionItem {
  const safeUrl = validateSafeExternalUrl(input.url);
  const actions: BrowserActionStep[] =
    input.actions && input.actions.length > 0
      ? input.actions
      : [
          { type: 'goto', url: safeUrl.toString(), description: `Open ${safeUrl.hostname}` },
          { type: 'extract', description: 'Read visible page content' },
          { type: 'screenshot', description: 'Capture verified screenshot' },
        ];

  const permissionPrompt = `I need permission to open ${safeUrl.toString()} and perform the requested actions (${actions
    .map((a) => a.type)
    .join(', ')}).`;

  const session = createBrowserSession({
    url: safeUrl.toString(),
    goal: input.goal.trim() || `Inspect ${safeUrl.hostname}`,
    actions,
    permissionPrompt,
  });

  logActivity({
    action: `Browser permission requested: ${safeUrl.hostname}`,
    actor: 'Browser Controller',
    toolUsed: 'Playwright Permission Guard',
    approvalRequired: true,
    resultSummary: session.goal,
    status: 'Pending Approval',
  });

  return session;
}

export function denyBrowserSession(id: string): BrowserSessionItem | null {
  const existing = getBrowserSession(id);
  if (!existing) return null;
  const denied = updateBrowserSession(id, {
    status: 'denied',
    verified: false,
    errorMessage: 'Denied by owner.',
    completedAt: new Date().toISOString(),
  })!;
  logActivity({
    action: `Denied browser access: ${existing.url}`,
    actor: 'Owner',
    toolUsed: 'Playwright Permission Guard',
    approvalRequired: true,
    resultSummary: 'Owner denied website control request',
    status: 'Info',
  });
  return denied;
}

export async function executeApprovedBrowserSession(id: string): Promise<BrowserSessionItem> {
  const session = getBrowserSession(id);
  if (!session) throw new Error('Browser permission session not found.');
  if (session.status === 'denied') throw new Error('This browser request was already denied by the owner.');

  const executablePath = findChromiumExecutable();
  if (!executablePath) {
    const failed = updateBrowserSession(id, {
      status: 'failed',
      verified: false,
      errorMessage: 'No Chromium browser binary found on server to execute real automation.',
      completedAt: new Date().toISOString(),
    })!;
    return failed;
  }

  // Re-validate initial URL before launching browser
  const safeInitialUrl = validateSafeExternalUrl(session.url);
  updateBrowserSession(id, { status: 'running', errorMessage: null });

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  const stepResults: BrowserStepResult[] = [];
  let extractedText = '';
  let screenshotBase64: string | null = null;
  let pageTitle: string | null = null;
  let finalUrl: string | null = null;

  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    // Block navigation or network requests to private/loopback networks
    await page.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      if (!route.request().isNavigationRequest() && (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:'))) {
        await route.continue();
        return;
      }
      try {
        await assertPubliclyResolvableUrl(reqUrl);
        await route.continue();
      } catch {
        await route.abort('blockedbyclient');
      }
    });

    // Always navigate to initial approved URL if first step isn't already goto
    if (session.actions[0]?.type !== 'goto') {
      await page.goto(safeInitialUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 20000 });
    }

    for (let i = 0; i < session.actions.length; i++) {
      const step = session.actions[i];
      const stepNum = i + 1;
      try {
        if (step.type === 'goto') {
          const target = (await assertPubliclyResolvableUrl(step.url || session.url)).toString();
          await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 20000 });
          stepResults.push({ step: stepNum, type: 'goto', ok: true, detail: `Navigated to ${page.url()}` });
        } else if (step.type === 'click') {
          if (!step.selector) throw new Error('Missing selector for click step.');
          await page.locator(step.selector).first().click({ timeout: 8000 });
          await page.waitForLoadState('domcontentloaded').catch(() => {});
          stepResults.push({ step: stepNum, type: 'click', ok: true, detail: `Clicked "${step.selector}"` });
        } else if (step.type === 'fill') {
          if (!step.selector) throw new Error('Missing selector for fill step.');
          await page.locator(step.selector).first().fill(step.value ?? '', { timeout: 8000 });
          stepResults.push({ step: stepNum, type: 'fill', ok: true, detail: `Filled "${step.selector}"` });
        } else if (step.type === 'search') {
          const query = (step.value || '').toLowerCase();
          const bodyText = await page.evaluate(() => document.body?.innerText || '');
          const lines = bodyText
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l && (!query || l.toLowerCase().includes(query)));
          extractedText = lines.slice(0, 25).join('\n') || 'No matching text found on page.';
          stepResults.push({
            step: stepNum,
            type: 'search',
            ok: true,
            detail: `Found ${lines.length} matching line(s) for "${step.value || ''}"`,
          });
        } else if (step.type === 'extract') {
          const text = step.selector
            ? await page.locator(step.selector).first().innerText({ timeout: 8000 })
            : await page.evaluate(() => document.body?.innerText || '');
          extractedText = text.replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000);
          stepResults.push({
            step: stepNum,
            type: 'extract',
            ok: true,
            detail: `Extracted ${extractedText.length} characters from page`,
          });
        } else if (step.type === 'download') {
          if (!fs.existsSync(DOWNLOADS_ROOT)) fs.mkdirSync(DOWNLOADS_ROOT, { recursive: true });
          const downloadPromise = page.waitForEvent('download', { timeout: 10000 });
          if (step.selector) {
            await page.locator(step.selector).first().click();
          }
          const download = await downloadPromise;
          const safeName = path.basename(download.suggestedFilename() || `download_${Date.now()}`);
          const targetPath = path.resolve(DOWNLOADS_ROOT, safeName);
          if (!targetPath.startsWith(DOWNLOADS_ROOT + path.sep)) {
            throw new Error('Blocked unsafe download filename.');
          }
          await download.saveAs(targetPath);
          stepResults.push({ step: stepNum, type: 'download', ok: true, detail: `Saved file ${safeName}` });
        } else if (step.type === 'screenshot') {
          const buf = await page.screenshot({ type: 'png', fullPage: false });
          screenshotBase64 = buf.toString('base64');
          stepResults.push({ step: stepNum, type: 'screenshot', ok: true, detail: 'Captured live screenshot' });
        }
      } catch (stepErr) {
        stepResults.push({
          step: stepNum,
          type: step.type,
          ok: false,
          detail: stepErr instanceof Error ? stepErr.message : String(stepErr),
        });
      }
    }

    if (!screenshotBase64) {
      const buf = await page.screenshot({ type: 'png', fullPage: false }).catch(() => null);
      if (buf) screenshotBase64 = buf.toString('base64');
    }
    if (!extractedText) {
      extractedText = (await page.evaluate(() => document.body?.innerText || '').catch(() => '')).trim().slice(0, 4000);
    }

    const sanitizedExtract = sanitizeUntrustedWebText(extractedText);
    extractedText = sanitizedExtract.sanitized;

    pageTitle = await page.title().catch(() => null);
    finalUrl = page.url();

    const allOk = stepResults.every((s) => s.ok);
    const updated = updateBrowserSession(id, {
      status: allOk ? 'completed' : 'failed',
      pageTitle,
      finalUrl,
      extractedText,
      screenshotBase64,
      stepResults,
      verified: allOk && Boolean(finalUrl),
      errorMessage: allOk ? null : stepResults.filter((s) => !s.ok).map((s) => s.detail).join(' | '),
      completedAt: new Date().toISOString(),
    })!;

    logActivity({
      action: `${allOk ? 'Verified browser workflow' : 'Browser workflow had errors'}: ${pageTitle || session.url}`,
      actor: 'Browser Controller',
      toolUsed: 'Playwright Chromium',
      approvalRequired: true,
      resultSummary: `${stepResults.filter((s) => s.ok).length}/${stepResults.length} steps succeeded`,
      status: allOk ? 'Success' : 'Failed',
    });

    return updated;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const failed = updateBrowserSession(id, {
      status: 'failed',
      stepResults,
      verified: false,
      errorMessage: errMsg,
      completedAt: new Date().toISOString(),
    })!;
    logActivity({
      action: `Browser workflow failed: ${session.url}`,
      actor: 'Browser Controller',
      toolUsed: 'Playwright Chromium',
      approvalRequired: true,
      resultSummary: errMsg.slice(0, 140),
      status: 'Failed',
    });
    return failed;
  } finally {
    await browser?.close().catch(() => {});
  }
}

export async function executeMultiUrlResearchBatch(
  urls: string[],
  maxUrls = 3
): Promise<Array<{ url: string; ok: boolean; title: string | null; excerpt: string; error?: string }>> {
  const executablePath = findChromiumExecutable();
  if (!executablePath || urls.length === 0) return [];

  const safeTargets: string[] = [];
  for (const raw of urls) {
    try {
      const safe = (await assertPubliclyResolvableUrl(raw)).toString();
      if (!safeTargets.includes(safe)) safeTargets.push(safe);
    } catch {
      // Skip unsafe URLs
    }
    if (safeTargets.length >= maxUrls) break;
  }
  if (safeTargets.length === 0) return [];

  const results: Array<{ url: string; ok: boolean; title: string | null; excerpt: string; error?: string }> = [];
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      if (!route.request().isNavigationRequest() && (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:'))) {
        await route.continue();
        return;
      }
      try {
        await assertPubliclyResolvableUrl(reqUrl);
        await route.continue();
      } catch {
        await route.abort('blockedbyclient');
      }
    });

    for (const target of safeTargets) {
      try {
        await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 12000 });
        const title = await page.title().catch(() => null);
        const rawBody = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
        const clean = sanitizeUntrustedWebText(rawBody);
        results.push({
          url: page.url(),
          ok: true,
          title,
          excerpt: clean.sanitized.slice(0, 1500),
        });
      } catch (err) {
        results.push({
          url: target,
          ok: false,
          title: null,
          excerpt: '',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } finally {
    await browser?.close().catch(() => {});
  }
  return results;
}
