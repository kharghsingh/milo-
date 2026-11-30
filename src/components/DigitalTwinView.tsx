import React, { useEffect, useState } from 'react';
import { Save, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { MarkdownText } from './MarkdownText';
import type { DigitalTwinProfile } from '../types';

interface DigitalTwinViewProps {
  twin: DigitalTwinProfile;
  onRefresh: () => void;
}

export const DigitalTwinView: React.FC<DigitalTwinViewProps> = ({ twin, onRefresh }) => {
  const [form, setForm] = useState<DigitalTwinProfile>(twin);
  const [briefTopic, setBriefTopic] = useState('');
  const [briefResult, setBriefResult] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setForm(twin);
  }, [twin]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/twin', {
      method: 'PUT',
      body: JSON.stringify(form),
    });
    setSavedMsg('Digital Twin profile updated.');
    onRefresh();
    setTimeout(() => setSavedMsg(null), 2500);
  };

  const handleGenerateBrief = async () => {
    setGenerating(true);
    try {
      const res = await apiFetch<{ brief: string }>('/api/twin/brief', {
        method: 'POST',
        body: JSON.stringify({ topic: briefTopic }),
      });
      setBriefResult(res.brief);
    } finally {
      setGenerating(false);
    }
  };

  const parseLines = (v: string) =>
    v
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-8">
      <div>
        <h2 className="text-2xl font-semibold text-white">Digital Twin</h2>
        <p className="text-sm text-slate-400 mt-1">
          Your owner-controlled operating profile. MILO uses this to tailor plans, briefs, and recommendations—never to impersonate you without authorization.
        </p>
      </div>

      {/* Next Actions & Brief Generator */}
      <div className="p-5 rounded-2xl bg-[#101222] border border-violet-500/25 space-y-4">
        <div className="text-sm font-medium text-white">Generate Twin Recommendation or Meeting Brief</div>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={briefTopic}
            onChange={(e) => setBriefTopic(e.target.value)}
            placeholder="Optional topic (e.g., Investor Demo Prep or Weekly Priority Plan)"
            className="flex-1 px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
          <button
            type="button"
            onClick={handleGenerateBrief}
            disabled={generating}
            className="px-4 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Sparkles className="w-4 h-4" />
            <span>{generating ? 'Preparing Brief...' : 'Generate Brief'}</span>
          </button>
        </div>
        {briefResult && (
          <div className="pt-3 border-t border-white/8">
            <MarkdownText content={briefResult} />
          </div>
        )}
      </div>

      {/* Editable Twin Form */}
      <form onSubmit={handleSave} className="p-6 rounded-2xl bg-[#101222] border border-white/8 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Owner Name</label>
            <input
              type="text"
              value={form.ownerName}
              onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Primary Role</label>
            <input
              type="text"
              value={form.roleTitle}
              onChange={(e) => setForm({ ...form, roleTitle: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Communication Style</label>
          <textarea
            rows={2}
            value={form.communicationStyle}
            onChange={(e) => setForm({ ...form, communicationStyle: e.target.value })}
            className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Working Style</label>
          <textarea
            rows={2}
            value={form.workingStyle}
            onChange={(e) => setForm({ ...form, workingStyle: e.target.value })}
            className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Goals (one per line)</label>
            <textarea
              rows={3}
              value={form.goals.join('\n')}
              onChange={(e) => setForm({ ...form, goals: parseLines(e.target.value) })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Preferred Workflows (one per line)</label>
            <textarea
              rows={3}
              value={form.preferredWorkflows.join('\n')}
              onChange={(e) => setForm({ ...form, preferredWorkflows: parseLines(e.target.value) })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Frequent Tools (one per line)</label>
            <textarea
              rows={3}
              value={form.frequentTools.join('\n')}
              onChange={(e) => setForm({ ...form, frequentTools: parseLines(e.target.value) })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Decision Principles (one per line)</label>
            <textarea
              rows={3}
              value={form.decisionPrinciples.join('\n')}
              onChange={(e) => setForm({ ...form, decisionPrinciples: parseLines(e.target.value) })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-emerald-400">{savedMsg || ''}</span>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Twin Profile</span>
          </button>
        </div>
      </form>
    </div>
  );
};
