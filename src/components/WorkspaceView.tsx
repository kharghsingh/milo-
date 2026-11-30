import React, { useState } from 'react';
import { Check, Download, OctagonX, Pause, Play, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { MarkdownText } from './MarkdownText';
import {
  AGENT_TYPES,
  type ActivityLogItem,
  type AgentType,
  type ProjectItem,
  type ReminderItem,
  type TaskItem,
  type TaskPriority,
} from '../types';

interface WorkspaceViewProps {
  tasks: TaskItem[];
  reminders: ReminderItem[];
  projects: ProjectItem[];
  activity: ActivityLogItem[];
  onRefresh: () => void;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  tasks,
  reminders,
  projects,
  activity,
  onRefresh,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [agentType, setAgentType] = useState<AgentType>('Personal Assistant Agent');
  const [projectId, setProjectId] = useState<string>('');
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);

  const [remTitle, setRemTitle] = useState('');
  const [remDue, setRemDue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const pendingApproval = tasks.filter((t) => t.status === 'Waiting for Approval');
  const inProgress = tasks.filter((t) => t.status === 'Planning' || t.status === 'Running' || t.status === 'Paused');
  const todayPending = tasks.filter((t) => t.status === 'Pending');
  const completedTasks = tasks.filter((t) => t.status === 'Completed' || t.status === 'Failed' || t.status === 'Cancelled');

  const handleDownloadWorkspaceFile = async (relativePath: string) => {
    const token = getAuthToken();
    const res = await fetch(`/api/workspace/download?path=${encodeURIComponent(relativePath)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = relativePath.split('/').pop() || 'deliverable.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateTask = async (e: React.FormEvent, runImmediately = false) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;
    setError(null);
    try {
      const created = await apiFetch<{ task: TaskItem }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          priority,
          agentType,
          projectId: projectId || null,
          requiresApproval,
        }),
      });
      setTitle('');
      setDescription('');
      setRequiresApproval(false);
      onRefresh();
      if (runImmediately) {
        await handleRunTask(created.task.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create task.');
    }
  };

  const handleRunTask = async (id: string) => {
    setBusyTaskId(id);
    setError(null);
    try {
      const res = await apiFetch<{ task: TaskItem }>(`/api/tasks/${id}/run`, { method: 'POST' });
      setSelectedTask(res.task);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleApproveTask = async (id: string) => {
    setBusyTaskId(id);
    setError(null);
    try {
      const res = await apiFetch<{ task: TaskItem }>(`/api/tasks/${id}/approve`, { method: 'POST' });
      setSelectedTask(res.task);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval execution failed.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handlePauseTask = async (id: string) => {
    const res = await apiFetch<{ task: TaskItem }>(`/api/tasks/${id}/pause`, { method: 'POST' });
    if (selectedTask?.id === id) setSelectedTask(res.task);
    onRefresh();
  };

  const handleResumeTask = async (id: string) => {
    setBusyTaskId(id);
    try {
      const res = await apiFetch<{ task: TaskItem }>(`/api/tasks/${id}/resume`, { method: 'POST' });
      setSelectedTask(res.task);
      onRefresh();
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleEmergencyStop = async () => {
    setError(null);
    await apiFetch('/api/tasks/emergency-stop', { method: 'POST' });
    onRefresh();
  };

  const handleCancelTask = async (id: string) => {
    await apiFetch(`/api/tasks/${id}/cancel`, { method: 'POST' });
    onRefresh();
  };

  const handleDeleteTask = async (id: string) => {
    await apiFetch(`/api/tasks/${id}`, { method: 'DELETE' });
    if (selectedTask?.id === id) setSelectedTask(null);
    onRefresh();
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remTitle.trim()) return;
    const dueIso = remDue ? new Date(remDue).toISOString() : new Date(Date.now() + 3600000).toISOString();
    await apiFetch('/api/reminders', {
      method: 'POST',
      body: JSON.stringify({ title: remTitle.trim(), dueAt: dueIso }),
    });
    setRemTitle('');
    setRemDue('');
    onRefresh();
  };

  const handleToggleReminder = async (r: ReminderItem) => {
    await apiFetch(`/api/reminders/${r.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: r.status === 'Pending' ? 'Completed' : 'Pending' }),
    });
    onRefresh();
  };

  const renderTaskRow = (t: TaskItem) => (
    <div
      key={t.id}
      className="p-3.5 rounded-xl bg-[#101222] border border-white/8 hover:border-violet-500/30 transition-colors space-y-2"
    >
      <div className="flex items-start justify-between gap-3">
        <button onClick={() => setSelectedTask(t)} className="text-left min-w-0 flex-1 cursor-pointer">
          <div className="text-sm font-medium text-white truncate">{t.title}</div>
          <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>{t.agentType}</span>
            <span>·</span>
            <span>{t.priority}</span>
            <span>·</span>
            <span className={t.status === 'Completed' ? 'text-emerald-400' : t.status === 'Failed' ? 'text-rose-400' : 'text-violet-300'}>
              {t.status}
            </span>
            {t.verified && (
              <>
                <span>·</span>
                <span className="text-emerald-400">Verified</span>
              </>
            )}
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {t.status === 'Pending' && (
            <button
              onClick={() => handleRunTask(t.id)}
              disabled={busyTaskId === t.id}
              className="px-2.5 py-1.5 rounded-lg milo-gradient-bg text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3 h-3" />
              <span>{busyTaskId === t.id ? 'Running...' : 'Run'}</span>
            </button>
          )}
          {(t.status === 'Running' || t.status === 'Planning') && (
            <button
              onClick={() => handlePauseTask(t.id)}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Pause className="w-3 h-3" />
              <span>Pause</span>
            </button>
          )}
          {t.status === 'Paused' && (
            <button
              onClick={() => handleResumeTask(t.id)}
              disabled={busyTaskId === t.id}
              className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Play className="w-3 h-3" />
              <span>Resume</span>
            </button>
          )}
          {t.status === 'Waiting for Approval' && (
            <>
              <button
                onClick={() => handleApproveTask(t.id)}
                disabled={busyTaskId === t.id}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3 h-3" />
                <span>{busyTaskId === t.id ? 'Executing...' : 'Approve'}</span>
              </button>
              <button
                onClick={() => handleCancelTask(t.id)}
                className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs cursor-pointer"
              >
                Cancel
              </button>
            </>
          )}
          <button
            onClick={() => handleDeleteTask(t.id)}
            className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
            title="Delete task"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {t.progress > 0 && t.progress < 100 && (
        <div className="w-full h-1.5 rounded-full bg-white/8 overflow-hidden">
          <div className="h-full milo-gradient-bg" style={{ width: `${t.progress}%` }} />
        </div>
      )}
    </div>
  );

  return (
    <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">Workspace & Autonomous Tasks</h2>
          <p className="text-sm text-slate-400 mt-1">
            13-stage autonomous task execution, pause/resume controls, error recovery, reminders, and verified deliverables.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 font-mono tabular-nums">
          <span>Pending {todayPending.length}</span>
          <span>·</span>
          <span>Approval {pendingApproval.length}</span>
          <span>·</span>
          <span>Completed {completedTasks.filter((t) => t.status === 'Completed').length}</span>
          {(inProgress.length > 0 || pendingApproval.length > 0 || todayPending.length > 0) && (
            <button
              onClick={handleEmergencyStop}
              className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white font-sans font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <OctagonX className="w-3.5 h-3.5" />
              <span>Emergency Stop</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* New Task Launcher */}
      <form
        onSubmit={(e) => handleCreateTask(e, true)}
        className="p-5 rounded-2xl bg-[#101222] border border-white/10 space-y-4"
      >
        <div className="text-sm font-medium text-white">Create & Assign Autonomous Task</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            placeholder="Task title (e.g., Prepare competitor analysis for MILO)"
            className="px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
          <div className="grid grid-cols-3 gap-2">
            <select
              value={agentType}
              onChange={(e) => setAgentType(e.target.value as AgentType)}
              className="px-2.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            >
              {AGENT_TYPES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className="px-2.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            >
              {(['Low', 'Medium', 'High', 'Urgent'] as TaskPriority[]).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="px-2.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            >
              <option value="">General</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
          placeholder="Describe the goal, constraints, and expected deliverable..."
          className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={requiresApproval}
              onChange={(e) => setRequiresApproval(e.target.checked)}
              className="rounded border-white/20 bg-[#090A14]"
            />
            <span>Require explicit owner approval before execution</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => handleCreateTask(e, false)}
              className="px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Queue Only
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Plan & Execute</span>
            </button>
          </div>
        </div>
      </form>

      {/* Pending Approval Banner Section */}
      {pendingApproval.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-amber-300">
            <ShieldAlert className="w-4 h-4" />
            <span>Pending Owner Approval ({pendingApproval.length})</span>
          </div>
          <div className="grid grid-cols-1 gap-3">{pendingApproval.map(renderTaskRow)}</div>
        </section>
      )}

      {/* Task Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="space-y-3">
          <h3 className="text-sm font-medium text-slate-200">Today's & In-Progress Tasks</h3>
          {todayPending.length === 0 && inProgress.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#101222]/50 border border-white/8 text-xs text-slate-500">
              No active or queued tasks. Launch one above or ask MILO in chat.
            </div>
          ) : (
            <div className="space-y-2.5">
              {inProgress.map(renderTaskRow)}
              {todayPending.map(renderTaskRow)}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-medium text-slate-200">Completed & Verified</h3>
          {completedTasks.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#101222]/50 border border-white/8 text-xs text-slate-500">
              Completed agent deliverables will appear here after verification.
            </div>
          ) : (
            <div className="space-y-2.5">{completedTasks.slice(0, 6).map(renderTaskRow)}</div>
          )}
        </section>
      </div>

      {/* Selected Task Inspector */}
      {selectedTask && (
        <div className="p-5 rounded-2xl bg-[#101222] border border-violet-500/30 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs text-violet-300 font-mono">{selectedTask.id}</div>
              <h4 className="text-base font-semibold text-white mt-0.5">{selectedTask.title}</h4>
              <div className="text-xs text-slate-400 mt-0.5">
                {selectedTask.agentType} · {selectedTask.status} · {selectedTask.verified ? 'Verified' : 'Unverified'}
              </div>
            </div>
            <button onClick={() => setSelectedTask(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          {selectedTask.plan.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-300">Execution Plan</div>
              <div className="space-y-1">
                {selectedTask.plan.map((step) => (
                  <div key={step.step} className="text-xs text-slate-300 flex items-start gap-2">
                    <span className="font-mono text-violet-300">{step.step}.</span>
                    <span>
                      <strong className="text-white">{step.title}:</strong> {step.detail} ({step.status})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedTask.deliverableFiles && selectedTask.deliverableFiles.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-white/8">
              <div className="text-xs font-medium text-emerald-300">Verified Workspace Deliverables</div>
              <div className="flex flex-wrap gap-2">
                {selectedTask.deliverableFiles.map((filePath) => (
                  <button
                    key={filePath}
                    onClick={() => handleDownloadWorkspaceFile(filePath)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 hover:bg-emerald-500/25 text-xs text-emerald-200 font-mono inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{filePath}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedTask.executionLog && selectedTask.executionLog.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-white/8">
              <div className="text-xs font-medium text-slate-300">
                Autonomous Problem-Solving Trace (Attempt {selectedTask.attempts}/{selectedTask.maxRetries + 1})
              </div>
              <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                {selectedTask.executionLog.map((entry, idx) => (
                  <div key={idx} className="text-xs flex items-start gap-2">
                    <span className={`font-mono shrink-0 ${entry.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
                      [{entry.stage}]
                    </span>
                    <span className="text-slate-300">{entry.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedTask.recoveryNotes && (
            <div className="p-2.5 rounded-lg bg-violet-500/10 border border-violet-500/25 text-xs text-violet-200">
              Recovery Log: {selectedTask.recoveryNotes}
            </div>
          )}

          {selectedTask.result && (
            <div className="pt-3 border-t border-white/8">
              <div className="text-xs font-medium text-slate-300 mb-2">Deliverable & Verification</div>
              <MarkdownText content={selectedTask.result} />
            </div>
          )}

          {selectedTask.errorDetails && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-200">
              {selectedTask.errorDetails}
            </div>
          )}
        </div>
      )}

      {/* Reminders, Projects, Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="space-y-3">
          <h3 className="text-sm font-medium text-slate-200">Upcoming Reminders</h3>
          <form onSubmit={handleAddReminder} className="flex gap-2">
            <input
              type="text"
              value={remTitle}
              onChange={(e) => setRemTitle(e.target.value)}
              placeholder="New reminder..."
              className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-white cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
          </form>
          <div className="space-y-1.5">
            {reminders.length === 0 ? (
              <p className="text-xs text-slate-500">No reminders set.</p>
            ) : (
              reminders.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#101222] border border-white/8 text-xs"
                >
                  <button
                    onClick={() => handleToggleReminder(r)}
                    className={`text-left flex-1 truncate cursor-pointer ${
                      r.status === 'Completed' ? 'line-through text-slate-500' : 'text-slate-200'
                    }`}
                  >
                    {r.title}
                  </button>
                  <span className="text-[11px] text-slate-500 font-mono shrink-0">
                    {new Date(r.dueAt).toLocaleDateString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-medium text-slate-200">Project Progress</h3>
          <div className="space-y-2.5">
            {projects.map((p) => (
              <div key={p.id} className="p-3 rounded-xl bg-[#101222] border border-white/8 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white truncate">{p.name}</span>
                  <span className="font-mono tabular-nums text-violet-300">{p.progress}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-white/8 overflow-hidden">
                  <div className="h-full milo-gradient-bg" style={{ width: `${p.progress}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-medium text-slate-200">Recent System Activity</h3>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {activity.length === 0 ? (
              <p className="text-xs text-slate-500">No activity recorded yet.</p>
            ) : (
              activity.slice(0, 8).map((a) => (
                <div key={a.id} className="p-2.5 rounded-lg bg-[#101222] border border-white/8 text-xs space-y-0.5">
                  <div className="text-slate-200 font-medium truncate">{a.action}</div>
                  <div className="text-[11px] text-slate-400">
                    {a.actor} · {a.toolUsed} · {a.status}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
