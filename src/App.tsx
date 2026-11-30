import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Blocks,
  Brain,
  Briefcase,
  Compass,
  FolderKanban,
  Globe,
  History,
  Info,
  LogOut,
  Menu,
  Mic,
  Settings,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch, setAuthToken, setUnauthorizedHandler } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { JarvisHomeView } from './components/JarvisHomeView';
import { WorkspaceView } from './components/WorkspaceView';
import { ProjectsView } from './components/ProjectsView';
import { MemoryView } from './components/MemoryView';
import { DigitalTwinView } from './components/DigitalTwinView';
import { VoiceView } from './components/VoiceView';
import { BrowserControlView } from './components/BrowserControlView';
import { CompletedLogView } from './components/CompletedLogView';
import { SettingsView } from './components/SettingsView';
import { IntegrationsView } from './components/IntegrationsView';
import { RoadmapView } from './components/RoadmapView';
import { AboutView } from './components/AboutView';
import type {
  ActivityLogItem,
  AuthStatus,
  DigitalTwinProfile,
  DiscoveryState,
  IntegrationItem,
  MemoryItem,
  NavSection,
  OwnerSettings,
  ProjectItem,
  ReminderItem,
  TaskItem,
  UsageLogItem,
} from './types';

const CONTROL_CENTER_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'twin', label: 'Digital Twin', icon: UserCheck },
  { id: 'voice', label: 'Voice Settings', icon: Mic },
  { id: 'browser', label: 'Permissions & Browser', icon: Globe },
  { id: 'workspace', label: 'Task History', icon: Briefcase },
  { id: 'log', label: 'Completed Work', icon: History },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'integrations', label: 'Connected Apps', icon: Blocks },
  { id: 'settings', label: 'AI Providers & Privacy', icon: Settings },
  { id: 'roadmap', label: 'Vision & 30-Step Roadmap', icon: Compass },
  { id: 'about', label: 'Investor Demo & About', icon: Info },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);

  const [settings, setSettings] = useState<OwnerSettings | null>(null);
  const [twin, setTwin] = useState<DigitalTwinProfile | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [activity, setActivity] = useState<ActivityLogItem[]>([]);
  const [usage, setUsage] = useState<UsageLogItem[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);

  const checkAuth = useCallback(async () => {
    const status = await apiFetch<AuthStatus>('/api/auth/status');
    setAuthStatus(status);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
    });
    checkAuth().catch(() => {});
  }, [checkAuth]);

  const loadWorkspaceData = useCallback(async () => {
    const [
      settingsRes,
      twinRes,
      discoveryRes,
      projectsRes,
      memoriesRes,
      tasksRes,
      remindersRes,
      activityRes,
      usageRes,
      integrationsRes,
    ] = await Promise.all([
      apiFetch<{ settings: OwnerSettings }>('/api/settings'),
      apiFetch<{ twin: DigitalTwinProfile }>('/api/twin'),
      apiFetch<{ discovery: DiscoveryState }>('/api/discovery'),
      apiFetch<{ projects: ProjectItem[] }>('/api/projects'),
      apiFetch<{ memories: MemoryItem[] }>('/api/memories'),
      apiFetch<{ tasks: TaskItem[] }>('/api/tasks'),
      apiFetch<{ reminders: ReminderItem[] }>('/api/reminders'),
      apiFetch<{ activity: ActivityLogItem[] }>('/api/activity'),
      apiFetch<{ usage: UsageLogItem[] }>('/api/usage'),
      apiFetch<{ integrations: IntegrationItem[] }>('/api/integrations'),
    ]);

    setSettings(settingsRes.settings);
    setTwin(twinRes.twin);
    setDiscovery(discoveryRes.discovery);
    setProjects(projectsRes.projects);
    setMemories(memoriesRes.memories);
    setTasks(tasksRes.tasks);
    setReminders(remindersRes.reminders);
    setActivity(activityRes.activity);
    setUsage(usageRes.usage);
    setIntegrations(integrationsRes.integrations);
  }, []);

  useEffect(() => {
    if (authStatus?.authenticated) {
      loadWorkspaceData().catch(() => {});
    }
  }, [authStatus?.authenticated, loadWorkspaceData]);

  const handleUpdateSettings = async (patch: Partial<OwnerSettings>) => {
    const res = await apiFetch<{ settings: OwnerSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    setSettings(res.settings);
  };

  const handleLockWorkspace = () => {
    setAuthToken(null);
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : null));
  };

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#090A14] flex items-center justify-center text-sm text-slate-400">
        Loading MILO...
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <AuthGate
        status={authStatus}
        onAuthenticated={async () => {
          await checkAuth();
          await loadWorkspaceData();
        }}
      />
    );
  }

  const pendingApprovalsCount = tasks.filter((t) => t.status === 'Waiting for Approval').length;

  // Minimal ChatGPT-Simple Main Screen with 3D Animated MILO Assistant
  if (activeNav === 'home' && settings) {
    return (
      <JarvisHomeView
        projects={projects}
        settings={settings}
        ownerName={twin?.ownerName || authStatus.ownerName}
        discovery={discovery}
        pendingPrompt={pendingPrompt}
        pendingApprovalsCount={pendingApprovalsCount}
        onDiscoveryChanged={setDiscovery}
        onConsumePendingPrompt={() => setPendingPrompt(null)}
        onOpenControlCenter={(section) => setActiveNav(section || 'memory')}
        onTasksChanged={loadWorkspaceData}
        onMemoriesChanged={loadWorkspaceData}
      />
    );
  }

  const activeNavMeta = CONTROL_CENTER_ITEMS.find((n) => n.id === activeNav);

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b border-white/8 space-y-3">
        <div className="flex items-center gap-3">
          <img src="/assets/milo-logo.svg" alt="MILO" className="w-8 h-8 shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white tracking-tight leading-none">Control Center</div>
            <div className="text-[11px] text-slate-400 mt-1 truncate">Owner Controlled</div>
          </div>
        </div>
        <button
          onClick={() => {
            setActiveNav('home');
            setMobileMenuOpen(false);
          }}
          className="w-full px-3 py-2 rounded-lg milo-gradient-bg text-white text-xs font-medium flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to MILO</span>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {CONTROL_CENTER_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setActiveNav(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                isActive ? 'bg-violet-500/20 text-white border border-violet-500/30' : 'text-slate-300 hover:bg-white/6 hover:text-white border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.id === 'workspace' && pendingApprovalsCount > 0 && (
                <span className="font-mono text-[11px] text-amber-300">{pendingApprovalsCount}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/8">
        <button
          onClick={handleLockWorkspace}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-4 h-4" />
          <span>Lock Session</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#090A14] flex">
      {/* Desktop Control Center Sidebar */}
      <aside className="hidden md:flex w-62 shrink-0 flex-col bg-[#101222] border-r border-white/8">
        {renderSidebarNav()}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-64 bg-[#101222] border-r border-white/10 h-full flex flex-col">
            <div className="flex items-center justify-end px-3 pt-3">
              <button onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0">{renderSidebarNav()}</div>
          </div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Control Center Viewport */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <header className="h-13 shrink-0 px-4 sm:px-6 border-b border-white/8 bg-[#101222]/50 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 rounded-lg text-slate-300 hover:bg-white/8"
              aria-label="Open Control Center navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              onClick={() => setActiveNav('home')}
              className="md:hidden px-2.5 py-1 rounded-lg bg-white/8 text-xs text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>MILO</span>
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline">Control Center</span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-medium text-white truncate">{activeNavMeta?.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-400 shrink-0">
            <span className="hidden sm:inline">{twin?.ownerName || authStatus.ownerName}</span>
            {pendingApprovalsCount > 0 && activeNav !== 'workspace' && (
              <button
                onClick={() => setActiveNav('workspace')}
                className="px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-200 whitespace-nowrap cursor-pointer"
              >
                {pendingApprovalsCount} Approval Needed
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto">
          {activeNav === 'workspace' && (
            <WorkspaceView
              tasks={tasks}
              reminders={reminders}
              projects={projects}
              activity={activity}
              onRefresh={loadWorkspaceData}
            />
          )}

          {activeNav === 'projects' && (
            <ProjectsView projects={projects} tasks={tasks} onRefresh={loadWorkspaceData} />
          )}

          {activeNav === 'memory' && <MemoryView memories={memories} onRefresh={loadWorkspaceData} />}

          {activeNav === 'twin' && twin && <DigitalTwinView twin={twin} onRefresh={loadWorkspaceData} />}

          {activeNav === 'voice' && settings && (
            <VoiceView settings={settings} onUpdateSettings={handleUpdateSettings} />
          )}

          {activeNav === 'browser' && <BrowserControlView />}

          {activeNav === 'log' && <CompletedLogView tasks={tasks} activity={activity} usage={usage} />}

          {activeNav === 'integrations' && (
            <IntegrationsView integrations={integrations} onRefresh={loadWorkspaceData} />
          )}

          {activeNav === 'settings' && settings && (
            <SettingsView
              settings={settings}
              authStatus={authStatus}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {activeNav === 'roadmap' && <RoadmapView />}

          {activeNav === 'about' && (
            <AboutView
              onLaunchDemoPrompt={(prompt) => {
                setPendingPrompt(prompt);
                setActiveNav('home');
              }}
              onOpenRoadmap={() => setActiveNav('roadmap')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
