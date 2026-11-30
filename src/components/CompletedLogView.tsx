import React, { useState } from 'react';
import { MarkdownText } from './MarkdownText';
import type { ActivityLogItem, TaskItem, UsageLogItem } from '../types';

interface CompletedLogViewProps {
  tasks: TaskItem[];
  activity: ActivityLogItem[];
  usage: UsageLogItem[];
}

export const CompletedLogView: React.FC<CompletedLogViewProps> = ({ tasks, activity, usage }) => {
  const [tab, setTab] = useState<'tasks' | 'activity' | 'usage'>('tasks');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const completedTasks = tasks.filter((t) => ['Completed', 'Failed', 'Cancelled'].includes(t.status));

  return (
    <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">Completed Log & Audit Trail</h2>
          <p className="text-sm text-slate-400 mt-1">
            Verified execution history, tool invocations, approval records, and model latency metrics.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#101222] border border-white/8 self-start">
          {(
            [
              { id: 'tasks', label: `Completed Tasks (${completedTasks.length})` },
              { id: 'activity', label: `Activity (${activity.length})` },
              { id: 'usage', label: `Model Usage (${usage.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                tab === t.id ? 'milo-gradient-bg text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'tasks' && (
        <div className="space-y-2.5">
          {completedTasks.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#101222]/50 border border-white/8 text-sm text-slate-500">
              No completed, failed, or cancelled tasks yet.
            </div>
          ) : (
            completedTasks.map((t) => (
              <div key={t.id} className="p-4 rounded-xl bg-[#101222] border border-white/8 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-white">{t.title}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      <span className="font-mono">{t.id}</span>
                      <span> · </span>
                      <span>{t.agentType}</span>
                      <span> · </span>
                      <span className={t.status === 'Completed' ? 'text-emerald-400' : 'text-rose-400'}>
                        {t.status}
                      </span>
                      <span> · </span>
                      <span>{t.verified ? 'Verified' : 'Not Verified'}</span>
                    </div>
                  </div>
                  <button
                    onClick={() => setExpandedId(expandedId === t.id ? null : t.id)}
                    className="text-xs text-violet-300 hover:text-white cursor-pointer shrink-0"
                  >
                    {expandedId === t.id ? 'Hide Output' : 'Inspect'}
                  </button>
                </div>

                {expandedId === t.id && (
                  <div className="pt-3 border-t border-white/8 space-y-2">
                    {t.result && <MarkdownText content={t.result} />}
                    {t.errorDetails && (
                      <div className="text-xs text-rose-300">{t.errorDetails}</div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'activity' && (
        <div className="overflow-x-auto rounded-xl border border-white/8 bg-[#101222]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/8 text-slate-400">
              <tr>
                <th className="py-3 px-4 font-medium">Time</th>
                <th className="py-3 px-4 font-medium">Action</th>
                <th className="py-3 px-4 font-medium">Actor</th>
                <th className="py-3 px-4 font-medium">Tool</th>
                <th className="py-3 px-4 font-medium">Approval</th>
                <th className="py-3 px-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6 text-slate-200">
              {activity.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 px-4 text-center text-slate-500">
                    No recorded activity yet.
                  </td>
                </tr>
              ) : (
                activity.map((a) => (
                  <tr key={a.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {new Date(a.createdAt).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-white">{a.action}</div>
                      <div className="text-slate-400 text-[11px]">{a.resultSummary}</div>
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">{a.actor}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap text-slate-300">{a.toolUsed}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">{a.approvalRequired ? 'Required' : 'Auto'}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">{a.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'usage' && (
        <div className="overflow-x-auto rounded-xl border border-white/8 bg-[#101222]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/8 text-slate-400">
              <tr>
                <th className="py-3 px-4 font-medium">Timestamp</th>
                <th className="py-3 px-4 font-medium">Provider</th>
                <th className="py-3 px-4 font-medium">Model</th>
                <th className="py-3 px-4 font-medium">Task Type</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Tokens</th>
                <th className="py-3 px-4 font-medium text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6 text-slate-200">
              {usage.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-slate-500">
                    No AI model invocations logged yet.
                  </td>
                </tr>
              ) : (
                usage.map((u) => (
                  <tr key={u.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {new Date(u.createdAt).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 px-4">{u.provider}</td>
                    <td className="py-2.5 px-4 font-mono">{u.model}</td>
                    <td className="py-2.5 px-4">{u.taskType}</td>
                    <td className="py-2.5 px-4">{u.status}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                      {(u.inputTokens ?? 0) + (u.outputTokens ?? 0) ||
                        Math.ceil((u.inputChars + u.outputChars) / 4)}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{u.latencyMs}ms</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
