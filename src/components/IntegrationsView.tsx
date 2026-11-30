import React, { useState } from 'react';
import { apiFetch } from '../lib/api';
import type { IntegrationItem } from '../types';
import { ErrorBoundary } from './ErrorBoundary';
import { GoogleWorkspacePanel } from './GoogleWorkspacePanel';

interface IntegrationsViewProps {
  integrations: IntegrationItem[];
  onRefresh: () => void;
}

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({ integrations, onRefresh }) => {
  const [githubTokenInput, setGithubTokenInput] = useState('');
  const [showGithubModal, setShowGithubModal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConnectGithub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showGithubModal) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/integrations/${showGithubModal}/connect-github`, {
        method: 'POST',
        body: JSON.stringify({ token: githubTokenInput.trim() || undefined }),
      });
      setGithubTokenInput('');
      setShowGithubModal(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async (id: string) => {
    await apiFetch(`/api/integrations/${id}/disconnect`, { method: 'POST' });
    onRefresh();
  };

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-8">
      <div>
        <h2 className="text-2xl font-semibold text-white">Plugins & Integrations</h2>
        <p className="text-sm text-slate-400 mt-1">
          Permission-based connectors. MILO only marks an integration as connected after live credential verification.
        </p>
      </div>

      <ErrorBoundary>
        <GoogleWorkspacePanel onStatusChanged={onRefresh} />
      </ErrorBoundary>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {integrations.map((item) => {
          const isConnected = item.status === 'connected';
          const isSystemBuiltIn = ['google-search', 'local-files', 'task-engine'].includes(item.provider);
          const isGithub = item.provider === 'github';
          const isGoogleWorkspace = ['gmail', 'google-drive', 'google-contacts'].includes(item.provider);

          return (
            <div key={item.id} className="p-5 rounded-2xl bg-[#101222] border border-white/8 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-white">{item.name}</h3>
                    <div className="text-xs mt-0.5">
                      <span className={isConnected ? 'text-emerald-400' : 'text-slate-400'}>
                        {isConnected ? 'Connected' : 'Disconnected'}
                      </span>
                      {item.accountLabel && <span className="text-slate-400"> · {item.accountLabel}</span>}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{item.description}</p>
                <div className="text-[11px] text-slate-400">
                  Permissions: {item.scopes.join(', ')}
                </div>
                <div className="text-[11px] text-slate-400">
                  Actions: {item.availableActions.join(' · ')}
                </div>
                {item.errorMessage && (
                  <div className="text-xs text-rose-300">{item.errorMessage}</div>
                )}
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-white/8 text-xs">
                <span className="text-slate-500 font-mono">
                  {item.lastSynced ? `Synced ${new Date(item.lastSynced).toLocaleDateString()}` : 'Not synced'}
                </span>

                {isSystemBuiltIn ? (
                  <span className="text-slate-400">Core Module</span>
                ) : isGithub ? (
                  isConnected ? (
                    <button
                      onClick={() => handleDisconnect(item.id)}
                      className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-rose-500/20 text-slate-200 cursor-pointer"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setError(null);
                        setShowGithubModal(item.id);
                      }}
                      className="px-3 py-1.5 rounded-lg milo-gradient-bg text-white font-medium cursor-pointer"
                    >
                      Verify GitHub Token
                    </button>
                  )
                ) : isGoogleWorkspace ? (
                  <span className={isConnected ? 'text-emerald-400 font-medium' : 'text-violet-300'}>
                    {isConnected ? 'Active in Workspace Hub' : 'Sign in above'}
                  </span>
                ) : (
                  <span className="text-slate-500">OAuth Setup Required</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showGithubModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleConnectGithub}
            className="w-full max-w-md p-6 rounded-2xl bg-[#101222] border border-violet-500/30 space-y-4"
          >
            <h3 className="text-base font-semibold text-white">Connect GitHub Account</h3>
            <p className="text-xs text-slate-400">
              Enter a read-only GitHub Personal Access Token (or leave empty to verify server GITHUB_TOKEN). MILO verifies it live against api.github.com/user.
            </p>
            <input
              type="password"
              value={githubTokenInput}
              onChange={(e) => setGithubTokenInput(e.target.value)}
              placeholder="github_pat_..."
              className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white"
            />
            {error && <div className="text-xs text-rose-300">{error}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowGithubModal(null)}
                className="px-3.5 py-2 rounded-lg bg-white/6 text-xs text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium cursor-pointer"
              >
                {busy ? 'Verifying...' : 'Verify & Connect'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
