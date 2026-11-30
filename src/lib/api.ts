let authToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(cb: () => void) {
  onUnauthorizedCallback = cb;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    authToken = null;
    onUnauthorizedCallback?.();
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface StreamCallbacks {
  onStage?: (stage: string) => void;
  onToken?: (chunk: string) => void;
  onPermission?: (session: import('../types').BrowserSessionItem) => void;
  onMetrics?: (metrics: import('../types').PerformanceMetrics) => void;
  onMemoryProposal?: (memory: import('../types').MemoryItem) => void;
  onDone?: (payload: { message: unknown; analysis: unknown }) => void;
  onError?: (error: string) => void;
}

export async function streamChat(
  body: Record<string, unknown>,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (res.status === 401) {
    authToken = null;
    onUnauthorizedCallback?.();
    callbacks.onError?.('Session expired. Please sign in again.');
    return;
  }

  if (!res.ok || !res.body) {
    const errJson = await res.json().catch(() => ({ error: 'Stream failed' }));
    callbacks.onError?.((errJson as { error?: string }).error || 'Stream failed');
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';

    for (const block of blocks) {
      const lines = block.split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event: ')) eventName = line.slice(7).trim();
        if (line.startsWith('data: ')) dataStr += line.slice(6);
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (eventName === 'stage') callbacks.onStage?.(parsed.stage);
        else if (eventName === 'token') callbacks.onToken?.(parsed.text);
        else if (eventName === 'permission' && parsed.session) callbacks.onPermission?.(parsed.session);
        else if (eventName === 'metrics') callbacks.onMetrics?.(parsed);
        else if (eventName === 'memory_proposal' && parsed.memory) callbacks.onMemoryProposal?.(parsed.memory);
        else if (eventName === 'done') callbacks.onDone?.(parsed);
        else if (eventName === 'error') callbacks.onError?.(parsed.error);
      } catch {
        // Ignore partial chunk parse
      }
    }
  }
}
