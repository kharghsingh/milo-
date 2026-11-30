import React, { useEffect, useState } from 'react';
import { Check, Download, FileCode2, Globe, KeyRound, Play, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import type { BrowserActionStep, BrowserSessionItem, ScopedPermissionItem, WorkspaceFileItem } from '../types';

interface BrowserStatus {
  available: boolean;
  engine: string;
  executablePath: string | null;
  supportedActions: string[];
  note: string;
}

export const BrowserControlView: React.FC = () => {
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const [sessions, setSessions] = useState<BrowserSessionItem[]>([]);
  const [files, setFiles] = useState<WorkspaceFileItem[]>([]);
  const [permissions, setPermissions] = useState<ScopedPermissionItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<{ relativePath: string; content: string } | null>(null);

  const [url, setUrl] = useState('https://example.com');
  const [goal, setGoal] = useState('Open the page, inspect its content, and capture a verified screenshot.');
  const [searchTerm, setSearchTerm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newFilePath, setNewFilePath] = useState('');
  const [newFileContent, setNewFileContent] = useState('');
  const [showNewFile, setShowNewFile] = useState(false);

  const [permScope, setPermScope] = useState('autonomous_research');
  const [permTool, setPermTool] = useState('Research Agent');
  const [permMinutes, setPermMinutes] = useState<string>('60');

  const loadAll = async () => {
    const [stRes, sessRes, filesRes, permsRes] = await Promise.all([
      apiFetch<BrowserStatus>('/api/browser/status'),
      apiFetch<{ sessions: BrowserSessionItem[] }>('/api/browser/sessions'),
      apiFetch<{ files: WorkspaceFileItem[] }>('/api/workspace/files'),
      apiFetch<{ permissions: ScopedPermissionItem[] }>('/api/permissions'),
    ]);
    setStatus(stRes);
    setSessions(sessRes.sessions);
    setFiles(filesRes.files);
    setPermissions(permsRes.permissions);
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, []);

  const handleRequestBrowser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || !goal.trim()) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const actions: BrowserActionStep[] = [
        { type: 'goto', url: url.trim(), description: `Open ${url.trim()}` },
      ];
      if (searchTerm.trim()) {
        actions.push({ type: 'search', value: searchTerm.trim(), description: `Search page for "${searchTerm.trim()}"` });
      } else {
        actions.push({ type: 'extract', description: 'Extract visible page text' });
      }
      actions.push({ type: 'screenshot', description: 'Capture verified screenshot' });

      await apiFetch('/api/browser/request', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim(), goal: goal.trim(), actions }),
      });
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create browser permission request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAllow = async (id: string) => {
    setRunningId(id);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/browser/${id}/allow`, { method: 'POST' });
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Browser execution failed.');
    } finally {
      setRunningId(null);
    }
  };

  const handleDeny = async (id: string) => {
    await apiFetch(`/api/browser/${id}/deny`, { method: 'POST' });
    await loadAll();
  };

  const handleOpenFile = async (relativePath: string) => {
    const res = await apiFetch<{ file: { relativePath: string; content: string } }>(
      `/api/workspace/file?path=${encodeURIComponent(relativePath)}`
    );
    setSelectedFile(res.file);
  };

  const handleSaveNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFilePath.trim()) return;
    setErrorMsg(null);
    try {
      await apiFetch('/api/workspace/files', {
        method: 'POST',
        body: JSON.stringify({ relativePath: newFilePath.trim(), content: newFileContent }),
      });
      setNewFilePath('');
      setNewFileContent('');
      setShowNewFile(false);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save workspace file.');
    }
  };

  const handleDeleteFile = async (relativePath: string) => {
    await apiFetch(`/api/workspace/file?path=${encodeURIComponent(relativePath)}`, { method: 'DELETE' });
    if (selectedFile?.relativePath === relativePath) setSelectedFile(null);
    await loadAll();
  };

  const handleDownloadFile = async (relativePath: string) => {
    const token = getAuthToken();
    const res = await fetch(`/api/workspace/download?path=${encodeURIComponent(relativePath)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const urlObj = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = urlObj;
    a.download = relativePath.split('/').pop() || 'file.txt';
    a.click();
    URL.revokeObjectURL(urlObj);
  };

  const handleGrantPermission = async (e: React.FormEvent) => {
    e.preventDefault();
    const mins = permMinutes === 'persistent' ? null : Number(permMinutes);
    await apiFetch('/api/permissions', {
      method: 'POST',
      body: JSON.stringify({
        scope: permScope,
        tool: permTool,
        expiresInMinutes: mins,
      }),
    });
    await loadAll();
  };

  const handleRevokePermission = async (id: string) => {
    await apiFetch(`/api/permissions/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleEmergencyRevokeAll = async () => {
    await apiFetch('/api/permissions/emergency-revoke', { method: 'POST' });
    await loadAll();
  };

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-8">
      <div>
        <h2 className="text-2xl font-semibold text-white">Permissions, Browser Control & Workspace Files</h2>
        <p className="text-sm text-slate-400 mt-1">
          MILO never opens websites or runs browser actions without your explicit Allow confirmation. All project files are sandboxed inside MILO Workspace.
        </p>
      </div>

      {status && (
        <div className="p-4 rounded-xl bg-[#101222] border border-white/8 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <Globe className={`w-4 h-4 shrink-0 ${status.available ? 'text-emerald-400' : 'text-amber-300'}`} />
            <div>
              <div className="font-medium text-white">
                Browser Engine: {status.engine} ({status.available ? 'Chromium Ready' : 'Binary Missing'})
              </div>
              <div className="text-slate-400 mt-0.5">{status.note}</div>
            </div>
          </div>
          <div className="font-mono text-slate-400 shrink-0">
            Actions: {status.supportedActions.join(' · ')}
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">{errorMsg}</div>
      )}

      {/* Request Browser Action */}
      <form onSubmit={handleRequestBrowser} className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-4">
        <div className="text-sm font-medium text-white">Request Browser Automation Task</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Target Website URL (http/https)</label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Optional Text Search Filter</label>
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Leave empty to extract full visible page text"
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1">Goal / Requested Actions</label>
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="px-4 py-2 rounded-lg milo-gradient-bg text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{submitting ? 'Preparing...' : 'Queue Browser Permission Request'}</span>
        </button>
      </form>

      {/* Browser Permission & Execution History */}
      <section className="space-y-3">
        <h3 className="text-sm font-medium text-slate-300">Browser Sessions & Permission Queue ({sessions.length})</h3>
        {sessions.length === 0 ? (
          <div className="p-6 rounded-xl bg-[#101222] border border-white/8 text-xs text-slate-400">
            No browser control requests yet. Ask MILO in chat to inspect a URL or queue one above.
          </div>
        ) : (
          <div className="space-y-3">
            {sessions.map((s) => (
              <div key={s.id} className="p-4 rounded-xl bg-[#101222] border border-white/8 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white truncate">{s.url}</div>
                    <div className="text-xs text-slate-400 mt-0.5">{s.goal}</div>
                  </div>
                  <div className="text-xs font-mono shrink-0 text-slate-300">
                    {s.status} {s.verified ? '· Verified' : ''}
                  </div>
                </div>

                {s.status === 'waiting_approval' && (
                  <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2 text-xs text-amber-200">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{s.permissionPrompt}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleAllow(s.id)}
                        disabled={runningId === s.id}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{runningId === s.id ? 'Running...' : 'Allow'}</span>
                      </button>
                      <button
                        onClick={() => handleDeny(s.id)}
                        disabled={runningId === s.id}
                        className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-rose-500/20 text-xs font-medium text-slate-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Deny</span>
                      </button>
                    </div>
                  </div>
                )}

                {s.stepResults.length > 0 && (
                  <div className="space-y-1 text-xs text-slate-300">
                    {s.stepResults.map((st) => (
                      <div key={st.step} className="flex items-center gap-2">
                        <span className={st.ok ? 'text-emerald-400' : 'text-rose-400'}>
                          {st.ok ? '✓' : '✗'}
                        </span>
                        <span className="font-mono text-slate-400">[{st.type}]</span>
                        <span>{st.detail}</span>
                      </div>
                    ))}
                  </div>
                )}

                {s.extractedText && (
                  <pre className="p-3 rounded-lg bg-[#090A14] border border-white/8 text-xs text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap">
                    {s.extractedText}
                  </pre>
                )}

                {s.screenshotBase64 && (
                  <div className="rounded-lg overflow-hidden border border-white/10 max-w-md">
                    <img
                      src={`data:image/png;base64,${s.screenshotBase64}`}
                      alt={`Screenshot of ${s.url}`}
                      className="w-full h-auto block"
                    />
                  </div>
                )}

                {s.errorMessage && (
                  <div className="text-xs text-rose-300">{s.errorMessage}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Sandboxed Project Files */}
      <section className="space-y-3 pt-4 border-t border-white/8">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-white">Sandboxed Workspace Files ({files.length})</h3>
            <p className="text-xs text-slate-400">
              Files created by Coding/Writing agents or the owner inside <span className="font-mono">data/milo_workspace</span>.
            </p>
          </div>
          <button
            onClick={() => setShowNewFile(!showNewFile)}
            className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/12 text-xs text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New File</span>
          </button>
        </div>

        {showNewFile && (
          <form onSubmit={handleSaveNewFile} className="p-4 rounded-xl bg-[#101222] border border-white/10 space-y-3">
            <input
              value={newFilePath}
              onChange={(e) => setNewFilePath(e.target.value)}
              placeholder="e.g. notes/launch_plan.md"
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-white"
            />
            <textarea
              rows={4}
              value={newFileContent}
              onChange={(e) => setNewFileContent(e.target.value)}
              placeholder="File content..."
              className="w-full px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs font-mono text-white"
            />
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg milo-gradient-bg text-xs font-medium text-white cursor-pointer"
            >
              Save to Workspace
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-2">
            {files.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#101222] border border-white/8 text-xs text-slate-400">
                No workspace files yet. Run a Coding or Writing task in Workspace or create a file above.
              </div>
            ) : (
              files.map((f) => (
                <div
                  key={f.relativePath}
                  className="p-3 rounded-xl bg-[#101222] border border-white/8 flex items-center justify-between gap-2 text-xs"
                >
                  <button
                    onClick={() => handleOpenFile(f.relativePath)}
                    className="flex items-center gap-2 min-w-0 text-left text-slate-200 hover:text-white cursor-pointer"
                  >
                    <FileCode2 className="w-4 h-4 text-violet-400 shrink-0" />
                    <span className="font-mono truncate">{f.relativePath}</span>
                    <span className="text-slate-500 shrink-0">{f.size} B</span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => handleDownloadFile(f.relativePath)}
                      className="p-1 text-slate-400 hover:text-emerald-300 cursor-pointer"
                      title="Download file"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteFile(f.relativePath)}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                      title="Delete file"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {selectedFile && (
            <div className="p-4 rounded-xl bg-[#101222] border border-white/8 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono text-violet-300">{selectedFile.relativePath}</span>
                <button
                  onClick={() => setSelectedFile(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-[#090A14] text-xs font-mono text-slate-200 max-h-64 overflow-auto whitespace-pre-wrap">
                {selectedFile.content}
              </pre>
            </div>
          )}
        </div>
      </section>

      {/* Scoped Task Permissions */}
      <section className="space-y-4 pt-4 border-t border-white/8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-violet-300" />
              <span>Scoped Task Permissions ({permissions.filter((p) => !p.revoked).length} Active)</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Grant time-bounded or persistent task scopes so MILO can run approved workflows without interrupting every step, or revoke all instantly.
            </p>
          </div>
          {permissions.some((p) => !p.revoked) && (
            <button
              onClick={handleEmergencyRevokeAll}
              className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs text-rose-200 cursor-pointer whitespace-nowrap self-start"
            >
              Revoke All Active Grants
            </button>
          )}
        </div>

        <form onSubmit={handleGrantPermission} className="p-4 rounded-xl bg-[#101222] border border-white/8 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end text-xs">
          <div>
            <label className="block text-slate-400 mb-1">Permission Scope</label>
            <select
              value={permScope}
              onChange={(e) => setPermScope(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-white"
            >
              <option value="autonomous_research">autonomous_research</option>
              <option value="browser_inspection">browser_inspection</option>
              <option value="workspace_deliverables">workspace_deliverables</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Allowed Tool / Agent</label>
            <select
              value={permTool}
              onChange={(e) => setPermTool(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-white"
            >
              <option value="Research Agent">Research Agent</option>
              <option value="Planning Agent">Planning Agent</option>
              <option value="Coding Agent">Coding Agent</option>
              <option value="*">All Agents (*)</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Duration</label>
            <select
              value={permMinutes}
              onChange={(e) => setPermMinutes(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-white"
            >
              <option value="30">30 Minutes</option>
              <option value="60">1 Hour</option>
              <option value="1440">24 Hours</option>
              <option value="persistent">Until Revoked</option>
            </select>
          </div>
          <button
            type="submit"
            className="px-3.5 py-2 rounded-lg milo-gradient-bg text-white font-medium cursor-pointer"
          >
            Grant Scope
          </button>
        </form>

        {permissions.length > 0 && (
          <div className="space-y-2">
            {permissions.slice(0, 8).map((p) => {
              const expired = p.expiresAt ? new Date(p.expiresAt).getTime() <= Date.now() : false;
              const active = !p.revoked && !expired;
              return (
                <div key={p.id} className="p-3 rounded-xl bg-[#101222] border border-white/8 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="text-white font-mono">
                      {p.scope} · <span className="text-violet-300">{p.tool}</span>
                    </div>
                    <div className="text-slate-400 mt-0.5">
                      {p.revoked
                        ? 'Revoked'
                        : expired
                          ? 'Expired'
                          : p.expiresAt
                            ? `Active until ${new Date(p.expiresAt).toLocaleTimeString()}`
                            : 'Active until revoked'}
                    </div>
                  </div>
                  {active && (
                    <button
                      onClick={() => handleRevokePermission(p.id)}
                      className="px-2.5 py-1 rounded-lg bg-white/8 hover:bg-rose-500/20 text-slate-200 cursor-pointer shrink-0"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
