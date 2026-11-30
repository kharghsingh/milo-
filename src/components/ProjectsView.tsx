import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { ProjectItem, TaskItem } from '../types';

interface ProjectsViewProps {
  projects: ProjectItem[];
  tasks: TaskItem[];
  onRefresh: () => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({ projects, tasks, onRefresh }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !description.trim()) return;
    setBusy(true);
    try {
      await apiFetch('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      setName('');
      setDescription('');
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateProgress = async (p: ProjectItem, progress: number) => {
    await apiFetch(`/api/projects/${p.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        progress,
        status: progress === 100 ? 'Completed' : 'Active',
      }),
    });
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/projects/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-8">
      <div>
        <h2 className="text-2xl font-semibold text-white">Projects</h2>
        <p className="text-sm text-slate-400 mt-1">
          Organize goals, linked conversations, and autonomous agent tasks by project.
        </p>
      </div>

      <form onSubmit={handleCreate} className="p-5 rounded-2xl bg-[#101222] border border-white/10 space-y-3">
        <div className="text-sm font-medium text-white">New Project</div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            placeholder="Project name"
            className="px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            placeholder="Objective and scope"
            className="sm:col-span-2 px-3.5 py-2 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create Project</span>
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {projects.map((p) => {
          const linkedTasks = tasks.filter((t) => t.projectId === p.id);
          return (
            <div key={p.id} className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-white">{p.name}</h3>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {p.status} · <span className="font-mono tabular-nums">{linkedTasks.length}</span> linked task(s)
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(p.id)}
                  className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                  title="Delete project"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-slate-300">{p.description}</p>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Progress</span>
                  <span className="font-mono tabular-nums text-violet-300">{p.progress}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={p.progress}
                  onChange={(e) => handleUpdateProgress(p, Number(e.target.value))}
                  className="w-full accent-violet-500 cursor-pointer"
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
