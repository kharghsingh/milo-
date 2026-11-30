import React from 'react';
import { ArrowRight, Compass } from 'lucide-react';
import { getRegistrySummary } from '../data/miloRegistry';

interface AboutViewProps {
  onLaunchDemoPrompt: (prompt: string) => void;
  onOpenRoadmap?: () => void;
}

const INVESTOR_SCENARIOS = [
  {
    title: 'Demo 1 · Instant Understanding & Digital Twin',
    description:
      'MILO retrieves saved morning preferences, goals, and communication style in <2ms to deliver a personalized plan.',
    prompt: 'Using my saved morning preference and communication style, plan my ideal first 90 minutes tomorrow.',
  },
  {
    title: 'Demo 2 · Autonomous Research & Verified CSV Lead Sheet',
    description:
      'Launches a Research Agent workflow to find 20 potential customers for an AI SaaS product and export a deduplicated CSV file.',
    prompt:
      'Create a task for the Research Agent to research 20 potential customer segments & target companies for a B2B AI SaaS product and produce a clean verified CSV spreadsheet deliverable.',
  },
  {
    title: 'Demo 3 · Browser Control with Owner Allow/Deny Permission',
    description:
      'MILO asks explicit permission before opening any URL in headless Chromium, extracts sanitized text, and returns a live screenshot.',
    prompt: 'Open https://example.com and inspect the page for me.',
  },
  {
    title: 'Demo 4 · Verified Live Web Research & Citations',
    description:
      'Searches live web sources via Google Search grounding, compares trade-offs, and outputs clickable verified URLs.',
    prompt: 'Research the latest trends in local-first personal AI assistants in 2026 and compare trade-offs with sources.',
  },
  {
    title: 'Demo 5 · Hinglish Multilingual & Tone Adaptation',
    description:
      'Natural Hinglish conversation adapted to owner stress/urgency signals without sounding robotic.',
    prompt: 'Hinglish mein batao ki aaj ke top 3 priorities kaise organize karun without stress.',
  },
  {
    title: 'Demo 6 · Digital Twin Executive Review',
    description:
      'Synthesizes active projects, decision principles, and open tasks into the highest-leverage next 3 actions.',
    prompt: 'As my Digital Twin, review my active MILO Core Platform project and suggest the highest-leverage next 3 actions.',
  },
];

export const AboutView: React.FC<AboutViewProps> = ({ onLaunchDemoPrompt, onOpenRoadmap }) => {
  const summary = getRegistrySummary();

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <img src="/assets/milo-logo.svg" alt="MILO" className="w-12 h-12 shrink-0" />
          <div>
            <h2 className="text-2xl font-semibold text-white">MILO — Your AI Life Partner</h2>
            <p className="text-sm text-violet-300 mt-0.5">Central Intelligence · Owner Controlled · Human Personal Manager</p>
            <p className="text-sm text-slate-300 mt-3 max-w-2xl leading-relaxed">
              MILO is a modular, owner-controlled Personal AI Operating System that follows an explicit 13-stage autonomous loop—never claiming planned work is completed until deliverables are verified on disk or from live tools.
            </p>
          </div>
        </div>

        {onOpenRoadmap && (
          <button
            onClick={onOpenRoadmap}
            className="px-4 py-2 rounded-xl milo-gradient-bg text-xs font-medium text-white inline-flex items-center gap-2 shrink-0 self-start cursor-pointer whitespace-nowrap"
          >
            <Compass className="w-4 h-4" />
            <span>51 Modules &amp; 30-Step Registry</span>
          </button>
        )}
      </div>

      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-white">3–5 Minute Investor Demo Walkthrough</h3>
          <span className="text-xs text-slate-400 font-mono">
            {summary.modules.complete}/{summary.modules.total} Modules Live · {summary.roadmap.complete}/{summary.roadmap.total} Steps Verified
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {INVESTOR_SCENARIOS.map((sc) => (
            <div key={sc.title} className="p-4 rounded-xl bg-[#101222] border border-white/8 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-violet-300">{sc.title}</div>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">{sc.description}</p>
              </div>
              <button
                onClick={() => onLaunchDemoPrompt(sc.prompt)}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 self-start cursor-pointer"
              >
                <span>Run in Chat</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="p-5 rounded-2xl bg-[#101222] border border-white/8 space-y-3">
        <h3 className="text-sm font-semibold text-white">Verified System Capability Status</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1">
            <div className="font-medium text-emerald-400">Fully Implemented &amp; Verified</div>
            <ul className="text-slate-300 space-y-1">
              <li>3D Animated MILO Character (11 Visual States)</li>
              <li>Free-First Multi-Model Router, AI Council &amp; SSE</li>
              <li>13-Stage Autonomous Loop + Bounded Recovery</li>
              <li>Verified CSV Lead &amp; Workspace File Creation</li>
              <li>Playwright Browser Worker + SSRF &amp; Injection Guard</li>
              <li>Google Drive, Gmail &amp; Contacts Live OAuth</li>
              <li>Cloud SQL PostgreSQL + Firebase Auth &amp; Firestore</li>
              <li>&quot;Hello MILO&quot; / &quot;Hey MILO&quot; / &quot;MILO&quot; Voice &amp; Gemini TTS</li>
            </ul>
          </div>
          <div className="space-y-1">
            <div className="font-medium text-amber-300">Configurable / Platform Limits</div>
            <ul className="text-slate-300 space-y-1">
              <li>External AI Keys (Groq, OpenRouter, Cerebras, HF via Secrets)</li>
              <li>GitHub Integration (via verified PAT)</li>
              <li>Ollama Local-First Routing (requires local Ollama daemon)</li>
              <li>Wake-word runs while browser tab is open (native OS daemon planned)</li>
            </ul>
          </div>
          <div className="space-y-1">
            <div className="font-medium text-slate-400">Planned / Hardware Blocked</div>
            <ul className="text-slate-400 space-y-1">
              <li>Desktop OS Mouse/Keyboard Control (Native Companion)</li>
              <li>Google Calendar &amp; Notion OAuth Connectors</li>
              <li>WhatsApp / Telegram &amp; VoIP Phone Calling</li>
              <li>Smart Home IoT, Wearables &amp; Physical Robotics</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
