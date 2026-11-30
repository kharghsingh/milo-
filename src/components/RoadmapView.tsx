import React, { useMemo, useState } from 'react';
import { CheckCircle2, Clock, AlertCircle, Ban, Search } from 'lucide-react';
import {
  getRegistrySummary,
  MILO_30_ROADMAP_STEPS,
  MILO_51_MODULES,
  type RegistryStatus,
} from '../data/miloRegistry';

const STATUS_BADGE: Record<RegistryStatus, { label: string; className: string; icon: React.ComponentType<{ className?: string }> }> = {
  COMPLETE: { label: 'COMPLETE', className: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30', icon: CheckCircle2 },
  PARTIAL: { label: 'PARTIAL', className: 'text-amber-300 bg-amber-500/15 border-amber-500/30', icon: Clock },
  PLANNED: { label: 'PLANNED', className: 'text-blue-300 bg-blue-500/15 border-blue-500/30', icon: AlertCircle },
  BLOCKED: { label: 'BLOCKED', className: 'text-rose-300 bg-rose-500/15 border-rose-500/30', icon: Ban },
  MISSING: { label: 'MISSING', className: 'text-slate-300 bg-white/10 border-white/15', icon: AlertCircle },
};

export const RoadmapView: React.FC = () => {
  const [tab, setTab] = useState<'modules' | 'roadmap'>('modules');
  const [statusFilter, setStatusFilter] = useState<'ALL' | RegistryStatus>('ALL');
  const [query, setQuery] = useState('');

  const summary = useMemo(() => getRegistrySummary(), []);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MILO_51_MODULES.filter((m) => {
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.evidence.toLowerCase().includes(q) ||
        (m.limitation || '').toLowerCase().includes(q)
      );
    });
  }, [query, statusFilter]);

  const filteredSteps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MILO_30_ROADMAP_STEPS.filter((s) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.phase.toLowerCase().includes(q) ||
        s.completionCondition.toLowerCase().includes(q) ||
        s.evidence.toLowerCase().includes(q)
      );
    });
  }, [query, statusFilter]);

  return (
    <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">51-Module Vision &amp; 30-Step Roadmap Registry</h2>
          <p className="text-sm text-slate-400 mt-1">
            Honest requirements traceability across all 51 product modules and 30 roadmap steps—planned or hardware-dependent capabilities are never marked complete.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#101222] border border-white/8 self-start shrink-0">
          <button
            onClick={() => setTab('modules')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
              tab === 'modules' ? 'milo-gradient-bg text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            51 Feature Modules
          </button>
          <button
            onClick={() => setTab('roadmap')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
              tab === 'roadmap' ? 'milo-gradient-bg text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            30 Roadmap Steps
          </button>
        </div>
      </div>

      {/* Honest Completion Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="p-3.5 rounded-xl bg-[#101222] border border-white/8">
          <div className="text-[11px] text-slate-400">Tracked Total</div>
          <div className="text-xl font-semibold text-white font-mono mt-0.5">
            {tab === 'modules' ? summary.modules.total : summary.roadmap.total}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#101222] border border-emerald-500/20">
          <div className="text-[11px] text-emerald-300">Complete &amp; Verified</div>
          <div className="text-xl font-semibold text-white font-mono mt-0.5">
            {tab === 'modules' ? summary.modules.complete : summary.roadmap.complete}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#101222] border border-amber-500/20">
          <div className="text-[11px] text-amber-300">Partial</div>
          <div className="text-xl font-semibold text-white font-mono mt-0.5">
            {tab === 'modules' ? summary.modules.partial : summary.roadmap.partial}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#101222] border border-blue-500/20">
          <div className="text-[11px] text-blue-300">Planned</div>
          <div className="text-xl font-semibold text-white font-mono mt-0.5">
            {tab === 'modules' ? summary.modules.planned : summary.roadmap.planned}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#101222] border border-rose-500/20">
          <div className="text-[11px] text-rose-300">Blocked (Hardware)</div>
          <div className="text-xl font-semibold text-white font-mono mt-0.5">
            {tab === 'modules' ? summary.modules.blocked : summary.roadmap.blocked}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by module, phase, evidence, or limitation..."
            className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#101222] border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(['ALL', 'COMPLETE', 'PARTIAL', 'PLANNED', 'BLOCKED'] as const).map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                statusFilter === st
                  ? 'bg-violet-500/20 border-violet-500/40 text-white'
                  : 'bg-[#101222] border-white/8 text-slate-400 hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Registry Table */}
      {tab === 'modules' ? (
        <div className="space-y-2.5">
          {filteredModules.map((mod) => {
            const meta = STATUS_BADGE[mod.status];
            const Icon = meta.icon;
            return (
              <div key={mod.id} className="p-4 rounded-xl bg-[#101222] border border-white/8 space-y-1.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-xs text-slate-500 shrink-0">#{String(mod.id).padStart(2, '0')}</span>
                    <span className="text-sm font-medium text-white truncate">{mod.name}</span>
                    <span className="text-[11px] text-slate-400 shrink-0">· {mod.category}</span>
                  </div>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono shrink-0 self-start sm:self-auto ${meta.className}`}>
                    <Icon className="w-3 h-3" />
                    <span>{meta.label}</span>
                  </span>
                </div>
                <div className="text-xs text-slate-300">{mod.evidence}</div>
                {mod.limitation && (
                  <div className="text-xs text-amber-300/90">Honest Limitation: {mod.limitation}</div>
                )}
                <div className="text-[11px] text-slate-500 font-mono">
                  Dependencies: {mod.dependencies.join(', ')}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredSteps.map((st) => {
            const meta = STATUS_BADGE[st.status];
            const Icon = meta.icon;
            return (
              <div key={st.step} className="p-4 rounded-xl bg-[#101222] border border-white/8 space-y-1.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-xs text-violet-300 shrink-0">Step {st.step}/30</span>
                    <span className="text-sm font-medium text-white truncate">{st.title}</span>
                    <span className="text-[11px] text-slate-400 shrink-0">· {st.phase}</span>
                  </div>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono shrink-0 self-start sm:self-auto ${meta.className}`}>
                    <Icon className="w-3 h-3" />
                    <span>{meta.label}</span>
                  </span>
                </div>
                <div className="text-xs text-slate-300">Condition: {st.completionCondition}</div>
                <div className="text-[11px] text-slate-500 font-mono">Evidence: {st.evidence}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
