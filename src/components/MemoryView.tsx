import React, { useState } from 'react';
import { AlertTriangle, Check, Pencil, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { MarkdownText } from './MarkdownText';
import { MEMORY_CATEGORIES, type MemoryCategory, type MemoryItem } from '../types';

interface MemoryViewProps {
  memories: MemoryItem[];
  onRefresh: () => void;
}

export const MemoryView: React.FC<MemoryViewProps> = ({ memories, onRefresh }) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('Preferences');
  const [newContent, setNewContent] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [summarizing, setSummarizing] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');

  const filtered = memories.filter((m) => {
    const matchesCategory = categoryFilter === 'All' || m.category === categoryFilter;
    const matchesSearch =
      !search.trim() ||
      m.content.toLowerCase().includes(search.toLowerCase()) ||
      m.category.toLowerCase().includes(search.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    const res = await apiFetch<{ memory: MemoryItem; deduplicated: boolean }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify({
        category: newCategory,
        content: newContent.trim(),
        source: 'Owner Manual Entry',
      }),
    });
    setNewContent('');
    setNotice(
      res.deduplicated
        ? 'Similar memory already existed—relevance score reinforced instead of duplicating.'
        : res.memory.conflictWith
          ? 'Saved memory, and flagged a potential conflict with an existing memory.'
          : 'Memory saved.'
    );
    onRefresh();
  };

  const handleConfirm = async (id: string) => {
    await apiFetch(`/api/memories/${id}/confirm`, { method: 'POST' });
    setNotice('Memory confirmed and active in MILO context.');
    onRefresh();
  };

  const handleSaveEdit = async (id: string) => {
    if (!editContent.trim()) {
      setEditingId(null);
      return;
    }
    await apiFetch(`/api/memories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content: editContent.trim(), conflictWith: null }),
    });
    setEditingId(null);
    onRefresh();
  };

  const handleForget = async (id: string) => {
    await apiFetch(`/api/memories/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  const handleResolveConflict = async (id: string) => {
    await apiFetch(`/api/memories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ conflictWith: null }),
    });
    onRefresh();
  };

  const handleSummarize = async () => {
    setSummarizing(true);
    try {
      const res = await apiFetch<{ summary: string }>('/api/memories/summarize', { method: 'POST' });
      setSummary(res.summary);
    } finally {
      setSummarizing(false);
    }
  };

  const confirmedMemories = memories.filter((m) => m.confirmationStatus !== 'pending_confirmation');
  const pendingMemories = memories.filter((m) => m.confirmationStatus === 'pending_confirmation');

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">Persistent Memory</h2>
          <p className="text-sm text-slate-400 mt-1">
            Structured owner knowledge with explicit confirmation, confidence scoring, duplicate detection, and conflict inspection.
          </p>
        </div>
        <button
          onClick={handleSummarize}
          disabled={summarizing}
          className="px-3.5 py-2 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer self-start"
        >
          <Sparkles className="w-3.5 h-3.5 text-violet-300" />
          <span>{summarizing ? 'Summarizing...' : 'Summarize Memories'}</span>
        </button>
      </div>

      {/* What MILO Knows About You */}
      <section className="p-5 rounded-2xl bg-[#101222] border border-white/10 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">What MILO Knows About You</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Only confirmed memories shape MILO&apos;s personalized reasoning. Pending suggestions wait for your approval.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
            <span className="text-emerald-300">{confirmedMemories.length} Confirmed</span>
            {pendingMemories.length > 0 && (
              <span className="text-amber-300">{pendingMemories.length} Pending Approval</span>
            )}
          </div>
        </div>
        {confirmedMemories.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            {confirmedMemories.slice(0, 4).map((m) => (
              <div key={`know_${m.id}`} className="p-3 rounded-xl bg-[#090A14] border border-white/6 text-xs space-y-1">
                <div className="text-violet-300 font-medium">{m.category}</div>
                <div className="text-slate-200 line-clamp-2">{m.content}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {summary && (
        <div className="p-5 rounded-2xl bg-[#101222] border border-violet-500/30 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-violet-300">Memory Synthesis</span>
            <button onClick={() => setSummary(null)} className="text-xs text-slate-400 hover:text-white cursor-pointer">
              Close
            </button>
          </div>
          <MarkdownText content={summary} />
        </div>
      )}

      {/* Save Memory Form */}
      <form onSubmit={handleSave} className="p-5 rounded-2xl bg-[#101222] border border-white/10 space-y-3">
        <div className="text-sm font-medium text-white">Save Explicit Memory</div>
        <div className="flex flex-col sm:flex-row gap-3">
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
            className="sm:w-64 px-3 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
          >
            {MEMORY_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            required
            placeholder="e.g., I prefer concise executive briefs before detailed tables."
            className="flex-1 px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Save</span>
          </button>
        </div>
        {notice && <div className="text-xs text-violet-300">{notice}</div>}
      </form>

      {/* Search & Category Filter */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved memories..."
            className="w-full pl-10 pr-3.5 py-2 rounded-lg bg-[#101222] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="sm:w-64 px-3 py-2 rounded-lg bg-[#101222] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
        >
          <option value="All">All Categories ({memories.length})</option>
          {MEMORY_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Memory List */}
      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[#101222]/50 border border-white/8 text-center text-sm text-slate-500">
            No memories match this filter.
          </div>
        ) : (
          filtered.map((m) => {
            const isPending = m.confirmationStatus === 'pending_confirmation';
            return (
              <div
                key={m.id}
                className={`p-4 rounded-xl bg-[#101222] border space-y-2 ${
                  isPending ? 'border-amber-500/35' : 'border-white/8'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <span className="text-violet-300 font-medium">{m.category}</span>
                    <span>·</span>
                    <span>{m.source}</span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">
                      Confidence {Math.round((m.confidence ?? 0.9) * 100)}%
                    </span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">Relevance {Math.round(m.relevanceScore * 100)}%</span>
                    <span>·</span>
                    <span>Updated {new Date(m.updatedAt).toLocaleDateString()}</span>
                    {isPending && (
                      <span className="text-amber-300 font-medium">· Pending Confirmation</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isPending && (
                      <button
                        onClick={() => handleConfirm(m.id)}
                        className="px-2 py-1 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer mr-1"
                        title="Confirm memory"
                      >
                        <Check className="w-3 h-3" />
                        <span>Confirm</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setEditingId(m.id);
                        setEditContent(m.content);
                      }}
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                      title="Edit or correct"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleForget(m.id)}
                      className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                      title="Forget memory"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {editingId === m.id ? (
                  <div className="flex gap-2">
                    <input
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#090A14] border border-violet-500/40 text-sm text-white focus:outline-none"
                    />
                    <button
                      onClick={() => handleSaveEdit(m.id)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Save</span>
                    </button>
                  </div>
                ) : (
                  <p className="text-sm text-slate-200 leading-relaxed">{m.content}</p>
                )}

                {m.conflictWith && (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Potential conflict detected with memory {m.conflictWith}.</span>
                    </div>
                    <button
                      onClick={() => handleResolveConflict(m.id)}
                      className="underline hover:text-white cursor-pointer shrink-0"
                    >
                      Mark Resolved
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
