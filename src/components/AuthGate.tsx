import React, { useState } from 'react';
import { Lock, ArrowRight, ShieldCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthStatus } from '../types';

interface AuthGateProps {
  status: AuthStatus;
  onAuthenticated: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ status, onAuthenticated }) => {
  const [ownerName, setOwnerName] = useState(status.ownerName || 'Owner');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isClaimMode = !status.initialized;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (isClaimMode) {
        const res = await apiFetch<{ token: string }>('/api/auth/claim', {
          method: 'POST',
          body: JSON.stringify({ ownerName, passcode }),
        });
        setAuthToken(res.token);
      } else {
        const res = await apiFetch<{ token: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ passcode }),
        });
        setAuthToken(res.token);
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090A14] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#101222] milo-glow-border rounded-2xl p-8">
        <div className="flex items-center gap-3.5 mb-6">
          <img src="/assets/milo-logo.svg" alt="MILO" className="w-11 h-11 shrink-0" />
          <div>
            <h1 className="text-xl font-semibold text-white tracking-tight">MILO</h1>
            <p className="text-xs text-slate-400">Your AI Life Partner · Owner Controlled</p>
          </div>
        </div>

        <div className="mb-6">
          <h2 className="text-lg font-medium text-white">
            {isClaimMode ? 'Claim Owner Workspace' : `Welcome back, ${status.ownerName}`}
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            {isClaimMode
              ? 'Set your personal owner passcode to protect your memory, digital twin, and autonomous tasks.'
              : 'Enter your owner passcode to unlock your personal intelligence workspace.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {isClaimMode && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Owner Name</label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                required
                placeholder="Your name"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              {isClaimMode ? 'Create Passcode (min 4 characters)' : 'Owner Passcode'}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                required
                minLength={4}
                autoFocus
                placeholder="Enter passcode"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-[#090A14] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full milo-gradient-bg text-white text-sm font-medium py-2.5 px-4 rounded-lg flex items-center justify-center gap-2 hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
          >
            <span>{loading ? 'Verifying...' : isClaimMode ? 'Initialize MILO Workspace' : 'Unlock Workspace'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-white/8 flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="w-4 h-4 text-violet-400 shrink-0" />
          <span>Session credentials stay in memory and keys remain strictly server-side.</span>
        </div>
      </div>
    </div>
  );
};
