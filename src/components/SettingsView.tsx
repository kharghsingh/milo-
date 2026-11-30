import React, { useEffect, useState } from 'react';
import { Activity, Download, Lock, RefreshCw, Save, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  AuthStatus,
  DiscoveryState,
  MemoryPermissionMode,
  OwnerSettings,
  PerformanceMetrics,
  ProviderStatus,
  RoutingMode,
  VoiceConversationMode,
} from '../types';

interface SettingsViewProps {
  settings: OwnerSettings;
  authStatus: AuthStatus;
  onUpdateSettings: (patch: Partial<OwnerSettings>) => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ settings, authStatus, onUpdateSettings }) => {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [envFreeOnlyLock, setEnvFreeOnlyLock] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [form, setForm] = useState<OwnerSettings>(settings);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [latencyMetrics, setLatencyMetrics] = useState<PerformanceMetrics[]>([]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [passMsg, setPassMsg] = useState<string | null>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadProviders = () => {
    apiFetch<{ providers: ProviderStatus[]; freeOnlyMode: boolean; envFreeOnlyLock: boolean }>('/api/providers/status')
      .then((res) => {
        setProviders(res.providers);
        setEnvFreeOnlyLock(res.envFreeOnlyLock);
      })
      .catch(() => {});
  };

  const loadDiscoveryAndLatency = () => {
    apiFetch<{ discovery: DiscoveryState }>('/api/discovery')
      .then((res) => setDiscovery(res.discovery))
      .catch(() => {});
    apiFetch<{ metrics: PerformanceMetrics[] }>('/api/diagnostics/latency')
      .then((res) => setLatencyMetrics(res.metrics))
      .catch(() => {});
  };

  useEffect(() => {
    loadProviders();
    loadDiscoveryAndLatency();
  }, []);

  const handleTestProvider = async (id: string) => {
    setTestingId(id);
    try {
      await apiFetch(`/api/providers/${id}/test`, { method: 'POST' });
      loadProviders();
    } finally {
      setTestingId(null);
    }
  };

  const handleTestAll = async () => {
    setTestingAll(true);
    try {
      const res = await apiFetch<{ providers: ProviderStatus[] }>('/api/providers/test-all', { method: 'POST' });
      setProviders(res.providers);
    } finally {
      setTestingAll(false);
    }
  };

  const handleToggleProvider = async (id: string, enabled: boolean) => {
    const res = await apiFetch<{ settings: OwnerSettings }>(`/api/providers/${id}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    setForm(res.settings);
    await onUpdateSettings({ enabledProviders: res.settings.enabledProviders });
    loadProviders();
  };

  const handleToggleFreeOnly = async (freeOnlyMode: boolean) => {
    await onUpdateSettings({ freeOnlyMode });
    loadProviders();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateSettings(form);
    setSavedNotice('Settings saved.');
    setTimeout(() => setSavedNotice(null), 2500);
  };

  const handleChangePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg(null);
    try {
      await apiFetch('/api/auth/change-passcode', {
        method: 'POST',
        body: JSON.stringify({ currentPasscode, newPasscode }),
      });
      setCurrentPasscode('');
      setNewPasscode('');
      setPassMsg('Owner passcode updated.');
    } catch (err) {
      setPassMsg(err instanceof Error ? err.message : 'Failed to update passcode.');
    }
  };

  const handleExport = async () => {
    const data = await apiFetch<Record<string, unknown>>('/api/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `milo-owner-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto space-y-8">
      <div>
        <h2 className="text-2xl font-semibold text-white">Settings & Owner Control</h2>
        <p className="text-sm text-slate-400 mt-1">
          Configure free-first multi-model routing, cost protection, personality, language, security, and data portability.
        </p>
      </div>

      {/* Cost Protection & Multi-Provider Registry */}
      <section className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-white">Multi-Model AI Providers & Cost Protection</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Keys stay strictly in server environment variables. MILO prioritizes free tiers and never switches silently to paid models.
            </p>
          </div>
          <button
            type="button"
            onClick={handleTestAll}
            disabled={testingAll}
            className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {testingAll ? 'Testing Providers...' : 'Verify Configured Providers'}
          </button>
        </div>

        <div className="p-3.5 rounded-xl bg-[#090A14] border border-violet-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-white">
              FREE_ONLY Cost Protection {envFreeOnlyLock ? '· Enforced by Environment' : ''}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">
              Strictly blocks paid providers (OpenAI, Anthropic, DeepSeek) and paid model tiers. Automatic fallback uses free providers only.
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-200 shrink-0 cursor-pointer">
            <input
              type="checkbox"
              checked={form.freeOnlyMode}
              disabled={envFreeOnlyLock}
              onChange={(e) => handleToggleFreeOnly(e.target.checked)}
              className="accent-violet-500"
            />
            <span>{form.freeOnlyMode ? 'Active (Free Only)' : 'Unlocked'}</span>
          </label>
        </div>

        <div className="divide-y divide-white/8">
          {providers.map((p) => {
            const stateColor =
              p.verifiedState === 'working'
                ? 'text-emerald-400'
                : p.verifiedState === 'rate_limited'
                  ? 'text-amber-300'
                  : p.verifiedState === 'error'
                    ? 'text-rose-400'
                    : p.configured
                      ? 'text-slate-300'
                      : 'text-slate-500';
            const stateLabel =
              p.verifiedState === 'working'
                ? 'Verified Working'
                : p.verifiedState === 'rate_limited'
                  ? 'Rate-Limited (Paused)'
                  : p.verifiedState === 'error'
                    ? 'Error'
                    : p.configured
                      ? 'Configured (Untested)'
                      : 'Not Configured';

            return (
              <div key={p.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-white text-sm">{p.name}</span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-400">
                      {p.tier === 'free' ? 'Free Tier' : p.tier === 'local' ? 'Local' : 'Paid Optional'}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className={stateColor}>{stateLabel}</span>
                  </div>
                  <div className="text-slate-400 break-words">{p.note}</div>
                  {(p.totalRequests > 0 || p.lastLatencyMs !== null) && (
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      Requests {p.totalRequests} · Errors {p.totalErrors} · Tokens {p.totalTokens}
                      {p.lastLatencyMs !== null ? ` · Last ${p.lastLatencyMs}ms` : ''}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={(e) => handleToggleProvider(p.id, e.target.checked)}
                      className="accent-violet-500"
                    />
                    <span>Enabled</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => handleTestProvider(p.id)}
                    disabled={!p.configured || testingId === p.id}
                    className="px-2.5 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    {testingId === p.id ? 'Testing...' : 'Test'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Preferences Form */}
      <form onSubmit={handleSaveSettings} className="p-6 rounded-2xl bg-[#101222] border border-white/8 space-y-5">
        <h3 className="text-sm font-medium text-white">Intelligence, Personality & Language</h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Default Routing Mode</label>
            <select
              value={form.routingMode}
              onChange={(e) => setForm({ ...form, routingMode: e.target.value as RoutingMode })}
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            >
              <option value="auto">Auto Route (Task-Adaptive)</option>
              <option value="fast">Fast (Low Latency)</option>
              <option value="deep">Deep Reasoning</option>
              <option value="research">Web Research Grounded</option>
              <option value="council">AI Council Synthesis</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Primary Language</label>
            <select
              value={form.primaryLanguage}
              onChange={(e) => setForm({ ...form, primaryLanguage: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            >
              <option value="English">English</option>
              <option value="Hinglish">Hinglish</option>
              <option value="Hindi">Hindi</option>
              <option value="Punjabi">Punjabi</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Personality Tone</label>
            <select
              value={form.personalityTone}
              onChange={(e) =>
                setForm({ ...form, personalityTone: e.target.value as OwnerSettings['personalityTone'] })
              }
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            >
              <option value="balanced">Balanced (Human Personal Manager)</option>
              <option value="friendly">Friendly & Warm</option>
              <option value="professional">Executive & Professional</option>
              <option value="casual">Casual & Conversational</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Response Length</label>
            <select
              value={form.responseLength}
              onChange={(e) =>
                setForm({ ...form, responseLength: e.target.value as OwnerSettings['responseLength'] })
              }
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            >
              <option value="concise">Concise</option>
              <option value="balanced">Balanced</option>
              <option value="detailed">Detailed</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Voice Conversation Mode</label>
            <select
              value={form.voiceConversationMode || 'wake_word'}
              onChange={(e) =>
                setForm({ ...form, voiceConversationMode: e.target.value as VoiceConversationMode })
              }
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            >
              <option value="wake_word">Wake Word (&quot;Hello MILO&quot; / &quot;Hey MILO&quot;)</option>
              <option value="continuous">Continuous Follow-Up</option>
              <option value="push_to_talk">Push-to-Talk Only</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Personal Memory Permission</label>
            <select
              value={form.memoryPermissionMode || 'ask_before_saving'}
              onChange={(e) =>
                setForm({ ...form, memoryPermissionMode: e.target.value as MemoryPermissionMode })
              }
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            >
              <option value="ask_before_saving">Ask Permission Before Saving Personal Details</option>
              <option value="explicit_only">Explicit Commands Only</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Preferred Voice</label>
            <select
              value={form.voiceName || 'Kore'}
              onChange={(e) => setForm({ ...form, voiceName: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            >
              <option value="Kore">Kore (Warm &amp; Balanced)</option>
              <option value="Puck">Puck (Bright &amp; Expressive)</option>
              <option value="Charon">Charon (Calm &amp; Deep)</option>
              <option value="Fenrir">Fenrir (Crisp &amp; Focused)</option>
              <option value="Zephyr">Zephyr (Gentle &amp; Clear)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Speaking Speed ({(form.speechSpeed || 1.0).toFixed(2)}x)
            </label>
            <input
              type="range"
              min="0.8"
              max="1.35"
              step="0.05"
              value={form.speechSpeed || 1.0}
              onChange={(e) => setForm({ ...form, speechSpeed: Number(e.target.value) })}
              className="w-full accent-violet-500 mt-2"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-2">
          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.wakeWordEnabled ?? true}
              onChange={(e) => setForm({ ...form, wakeWordEnabled: e.target.checked })}
            />
            <span>Enable foreground &quot;Hello MILO&quot; / &quot;Hey MILO&quot; wake phrase detection</span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.autoSpeak}
              onChange={(e) => setForm({ ...form, autoSpeak: e.target.checked })}
            />
            <span>Automatically speak MILO replies aloud (streaming sentence-by-sentence)</span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.privacyLocalFirst}
              onChange={(e) => setForm({ ...form, privacyLocalFirst: e.target.checked })}
            />
            <span>Prefer local Ollama model when available for private queries</span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.notificationsEnabled}
              onChange={(e) => setForm({ ...form, notificationsEnabled: e.target.checked })}
            />
            <span>Enable approval and reminder alerts in workspace</span>
          </label>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-emerald-400">{savedNotice || ''}</span>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Preferences</span>
          </button>
        </div>
      </form>

      {/* Personal Discovery Onboarding Controls */}
      {discovery && (
        <section className="p-5 rounded-2xl bg-[#101222] border border-white/8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Sparkles className="w-4 h-4 text-violet-300" />
              <span>Personal Understanding &amp; Discovery</span>
              <span className="text-xs font-mono text-slate-400">({discovery.status})</span>
            </div>
            <p className="text-xs text-slate-400">
              Natural one-question-at-a-time personal discovery for tailoring MILO. Existing users are preserved automatically without forced onboarding.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {discovery.status !== 'in_progress' && (
              <button
                type="button"
                onClick={async () => {
                  const res = await apiFetch<{ discovery: DiscoveryState }>('/api/discovery/reset', { method: 'POST' });
                  setDiscovery(res.discovery);
                }}
                className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-white cursor-pointer"
              >
                {discovery.status === 'not_started' ? 'Start Discovery' : 'Restart Discovery'}
              </button>
            )}
            {discovery.status === 'in_progress' && (
              <button
                type="button"
                onClick={async () => {
                  const res = await apiFetch<{ discovery: DiscoveryState }>('/api/discovery/skip', { method: 'POST' });
                  setDiscovery(res.discovery);
                }}
                className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-slate-200 cursor-pointer"
              >
                Pause / Skip
              </button>
            )}
          </div>
        </section>
      )}

      {/* Real Latency & Performance Diagnostics */}
      <section className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-300" />
            <div>
              <h3 className="text-sm font-medium text-white">Performance &amp; Latency Diagnostics</h3>
              <p className="text-xs text-slate-400">
                Real server-measured stage timings for classification, memory retrieval, first token, and first spoken audio.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadDiscoveryAndLatency}
              className="p-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-300 cursor-pointer"
              title="Refresh diagnostics"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowDiagnostics((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-white cursor-pointer"
            >
              {showDiagnostics ? 'Hide Log' : `View (${latencyMetrics.length})`}
            </button>
          </div>
        </div>

        {showDiagnostics && (
          latencyMetrics.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">
              No chat turns recorded in this server session yet. Send a message or voice command to inspect timings.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2 pr-3 font-medium">Model / Provider</th>
                    <th className="py-2 pr-3 font-medium">Classify</th>
                    <th className="py-2 pr-3 font-medium">Memory</th>
                    <th className="py-2 pr-3 font-medium">First Token</th>
                    <th className="py-2 pr-3 font-medium">First Audio</th>
                    <th className="py-2 pr-3 font-medium">Total</th>
                    <th className="py-2 font-medium">Multi-Model</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6 font-mono tabular-nums text-slate-200">
                  {latencyMetrics.slice(0, 12).map((m) => (
                    <tr key={m.requestId}>
                      <td className="py-2 pr-3 font-sans">
                        {m.model} <span className="text-slate-500">({m.provider})</span>
                      </td>
                      <td className="py-2 pr-3 text-emerald-300">{m.classificationMs}ms</td>
                      <td className="py-2 pr-3 text-emerald-300">{m.memoryRetrievalMs}ms</td>
                      <td className="py-2 pr-3 text-blue-300">{m.firstTokenMs ?? '—'}ms</td>
                      <td className="py-2 pr-3 text-violet-300">{m.firstAudioMs != null ? `${m.firstAudioMs}ms` : 'Text only'}</td>
                      <td className="py-2 pr-3">{m.totalMs}ms</td>
                      <td className="py-2">{m.multiModelInvoked ? 'Council' : 'Single'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      {/* Owner Security & Export */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <form onSubmit={handleChangePasscode} className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-white">
            <Lock className="w-4 h-4 text-violet-300" />
            <span>Owner Passcode</span>
          </div>
          {authStatus.envOverride ? (
            <p className="text-xs text-slate-400">
              Passcode is currently enforced by the server-side MILO_OWNER_PASSCODE environment variable.
            </p>
          ) : (
            <>
              <input
                type="password"
                value={currentPasscode}
                onChange={(e) => setCurrentPasscode(e.target.value)}
                placeholder="Current passcode"
                required
                className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-white"
              />
              <input
                type="password"
                value={newPasscode}
                onChange={(e) => setNewPasscode(e.target.value)}
                placeholder="New passcode (min 4 chars)"
                required
                minLength={4}
                className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-white"
              />
              {passMsg && <div className="text-xs text-violet-300">{passMsg}</div>}
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
              >
                Update Passcode
              </button>
            </>
          )}
        </form>

        <div className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-3 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-medium text-white">Data Portability & Backup</h3>
            <p className="text-xs text-slate-400 mt-1">
              Export your complete MILO workspace—Digital Twin, memories, tasks, projects, chat history, and audit logs—as JSON.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExport}
            className="px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-2 self-start cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export Owner Data (JSON)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
