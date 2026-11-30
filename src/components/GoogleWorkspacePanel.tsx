import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bookmark,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import {
  deleteWorkspaceBookmark,
  ensureUserFirestoreDocs,
  getAccessToken,
  googleLogout,
  googleSignIn,
  initGoogleWorkspaceAuth,
  saveWorkspaceBookmark,
  subscribeWorkspaceBookmarks,
  type FirestoreWorkspaceBookmark,
} from '../lib/firebase';
import {
  createCloudNote,
  createDriveTextFile,
  createGoogleContact,
  deleteCloudNote,
  deleteDriveFile,
  deleteGoogleContact,
  getMyGoogleProfile,
  listCloudNotes,
  listDriveFiles,
  listGmailMessages,
  listGoogleContacts,
  readDriveFilePreview,
  renameDriveFile,
  sendGmailMessage,
  syncCloudMe,
  trashGmailMessage,
  updateGoogleContact,
  type CloudSqlNoteItem,
  type DriveFileItem,
  type GmailMessageSummary,
  type GoogleContactItem,
} from '../lib/googleWorkspace';
import { apiFetch } from '../lib/api';
import { ConfirmActionModal, type PendingConfirmation } from './ConfirmActionModal';
import { GoogleSignInButton } from './GoogleSignInButton';

type WorkspaceTab = 'drive' | 'gmail' | 'contacts' | 'saved';

interface GoogleWorkspacePanelProps {
  onStatusChanged?: () => void;
}

export const GoogleWorkspacePanel: React.FC<GoogleWorkspacePanelProps> = ({ onStatusChanged }) => {
  const [user, setUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('drive');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Drive state
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<DriveFileItem | null>(null);
  const [filePreview, setFilePreview] = useState<string>('');
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('');
  const [renameTarget, setRenameTarget] = useState<{ file: DriveFileItem; name: string } | null>(null);

  // Gmail state
  const [gmailQuery, setGmailQuery] = useState('');
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [gmailLoading, setGmailLoading] = useState(false);
  const [selectedMsg, setSelectedMsg] = useState<GmailMessageSummary | null>(null);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [showCompose, setShowCompose] = useState(false);

  // Contacts state
  const [contactsQuery, setContactsQuery] = useState('');
  const [myProfile, setMyProfile] = useState<GoogleContactItem | null>(null);
  const [contacts, setContacts] = useState<GoogleContactItem[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactEmail, setNewContactEmail] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [editingContact, setEditingContact] = useState<{
    contact: GoogleContactItem;
    name: string;
    email: string;
    phone: string;
  } | null>(null);

  // Saved Synced Items (Firestore + Cloud Notes)
  const [bookmarks, setBookmarks] = useState<FirestoreWorkspaceBookmark[]>([]);
  const [cloudNotes, setCloudNotes] = useState<CloudSqlNoteItem[]>([]);

  // Mandatory Confirmation Dialog
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const syncServerIntegrationFlags = useCallback(
    async (connected: boolean, accountLabel: string | null) => {
      try {
        await apiFetch('/api/integrations/google-sync', {
          method: 'POST',
          body: JSON.stringify({ connected, accountLabel }),
        });
        onStatusChanged?.();
      } catch {
        // Non-fatal UI sync
      }
    },
    [onStatusChanged]
  );

  const loadCloudNotesSafe = useCallback(async () => {
    try {
      await syncCloudMe();
      const notes = await listCloudNotes();
      setCloudNotes(notes);
    } catch {
      // Localized fallback if cloud persistence is temporarily unavailable
    }
  }, []);

  const loadDrive = useCallback(async (q = '') => {
    setDriveLoading(true);
    setErrorBanner(null);
    try {
      const files = await listDriveFiles(q);
      setDriveFiles(files);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Google Drive files.');
    } finally {
      setDriveLoading(false);
    }
  }, []);

  const loadGmail = useCallback(async (q = '') => {
    setGmailLoading(true);
    setErrorBanner(null);
    try {
      const msgs = await listGmailMessages(q);
      setMessages(msgs);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Gmail messages.');
    } finally {
      setGmailLoading(false);
    }
  }, []);

  const loadContacts = useCallback(async (q = '') => {
    setContactsLoading(true);
    setErrorBanner(null);
    try {
      const [profile, list] = await Promise.all([
        getMyGoogleProfile().catch(() => null),
        listGoogleContacts(q),
      ]);
      if (profile) setMyProfile(profile);
      setContacts(list);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Google Contacts.');
    } finally {
      setContactsLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = initGoogleWorkspaceAuth(
      (signedInUser) => {
        setUser(signedInUser);
        setNeedsAuth(false);
      },
      (currentUser) => {
        setUser(currentUser);
        setNeedsAuth(true);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user || needsAuth) {
      setBookmarks([]);
      return;
    }

    let unsubSnapshots: (() => void) | undefined;
    (async () => {
      try {
        await ensureUserFirestoreDocs(user);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to initialize profile.');
      }
      unsubSnapshots = subscribeWorkspaceBookmarks(
        user.uid,
        (items) => setBookmarks(items),
        (err) => setErrorBanner(err.message)
      );
      await loadCloudNotesSafe();
    })();

    return () => {
      unsubSnapshots?.();
    };
  }, [user, needsAuth, loadCloudNotesSafe]);

  useEffect(() => {
    if (needsAuth) return;
    if (activeTab === 'drive') loadDrive(driveQuery);
    else if (activeTab === 'gmail') loadGmail(gmailQuery);
    else if (activeTab === 'contacts') loadContacts(contactsQuery);
    else if (activeTab === 'saved') loadCloudNotesSafe();
  }, [activeTab, needsAuth]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setErrorBanner(null);
    try {
      const { user: signedInUser } = await googleSignIn();
      setUser(signedInUser);
      setNeedsAuth(false);
      await syncServerIntegrationFlags(true, signedInUser.email || signedInUser.displayName || 'Google Account');
      setStatusNotice(`Connected to Google Workspace as ${signedInUser.email || signedInUser.displayName}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await googleLogout();
    setUser(null);
    setNeedsAuth(true);
    setDriveFiles([]);
    setMessages([]);
    setContacts([]);
    setCloudNotes([]);
    setBookmarks([]);
    await syncServerIntegrationFlags(false, null);
    setStatusNotice('Disconnected Google Workspace session.');
  };

  const pinWorkspaceItem = async (item: {
    sourceType: 'drive' | 'gmail' | 'contacts';
    externalId: string;
    title: string;
    subtitle: string;
    url?: string;
    tags?: string[];
  }) => {
    if (!user) return;
    setErrorBanner(null);
    try {
      await saveWorkspaceBookmark(user.uid, item);
      await createCloudNote({
        sourceType: item.sourceType,
        externalId: item.externalId,
        title: item.title,
        summary: item.subtitle || item.title,
      }).catch(() => null);
      await loadCloudNotesSafe();
      setStatusNotice(`Saved "${item.title}" to MILO Workspace Notes.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save workspace item.');
    }
  };

  const runConfirmedAction = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    setErrorBanner(null);
    try {
      await pendingConfirm.onConfirm();
      setPendingConfirm(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Action failed.');
      setPendingConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const ensureActiveTokenOrPrompt = async (): Promise<boolean> => {
    const token = await getAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorBanner('Please sign in with Google to refresh your session.');
      return false;
    }
    return true;
  };

  return (
    <div className="p-5 sm:p-6 rounded-2xl bg-[#101222] border border-violet-500/25 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-white/8 pb-4">
        <div>
          <h3 className="text-lg font-semibold text-white">Google Workspace Hub</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Live Google Drive, Gmail, and Google Contacts tools. Changes to your files, emails, or contacts always ask for confirmation first.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!needsAuth && user ? (
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-xs font-medium text-emerald-300 flex items-center gap-1 justify-end">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{user.displayName || 'Google Connected'}</span>
                </div>
                <div className="text-[11px] text-slate-400">{user.email}</div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-rose-500/20 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          ) : (
            <GoogleSignInButton
              onClick={handleLogin}
              disabled={isLoggingIn}
              label={isLoggingIn ? 'Connecting...' : 'Sign in with Google'}
            />
          )}
        </div>
      </div>

      {statusNotice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <span>{statusNotice}</span>
          <button type="button" onClick={() => setStatusNotice(null)} className="text-emerald-300 hover:text-white cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {errorBanner && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="text-rose-300 hover:text-white cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {needsAuth ? (
        <div className="py-8 px-4 rounded-xl bg-[#090A14] border border-white/8 text-center space-y-3">
          <p className="text-sm text-slate-200">
            Connect your Google account to browse Google Drive, read and send Gmail messages, and manage Google Contacts inside MILO.
          </p>
          <div className="flex justify-center">
            <GoogleSignInButton
              onClick={handleLogin}
              disabled={isLoggingIn}
              label={isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Tabs */}
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'drive', label: 'Google Drive', icon: FolderOpen },
                { id: 'gmail', label: 'Gmail', icon: Mail },
                { id: 'contacts', label: 'Google Contacts', icon: Users },
                { id: 'saved', label: 'Saved Workspace Notes', icon: Bookmark },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    active
                      ? 'bg-violet-500/20 text-white border border-violet-500/40'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10 border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* DRIVE TAB */}
          {activeTab === 'drive' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <div className="flex-1 min-w-[200px] relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={driveQuery}
                    onChange={(e) => setDriveQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && loadDrive(driveQuery)}
                    placeholder="Search Google Drive files by name..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#090A14] border border-white/10 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => loadDrive(driveQuery)}
                  disabled={driveLoading}
                  className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/12 text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${driveLoading ? 'animate-spin' : ''}`} />
                  <span>Search</span>
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {driveFiles.length === 0 && !driveLoading && (
                    <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 text-xs text-slate-400">
                      No matching files found in Drive.
                    </div>
                  )}
                  {driveFiles.map((file) => (
                    <div
                      key={file.id}
                      className={`p-3.5 rounded-xl bg-[#090A14] border transition-colors space-y-2 ${
                        selectedFile?.id === file.id ? 'border-violet-500/50' : 'border-white/8'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!(await ensureActiveTokenOrPrompt())) return;
                            setSelectedFile(file);
                            setFilePreview('Loading preview...');
                            try {
                              const text = await readDriveFilePreview(file);
                              setFilePreview(text || '(Empty file)');
                            } catch (err) {
                              setFilePreview(err instanceof Error ? err.message : 'Preview unavailable.');
                            }
                          }}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="text-xs font-medium text-white truncate flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            <span className="truncate">{file.name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">{file.mimeType}</div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open in Google Drive"
                              className="p-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-300"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              pinWorkspaceItem({
                                sourceType: 'drive',
                                externalId: file.id,
                                title: file.name,
                                subtitle: file.mimeType,
                                url: file.webViewLink,
                                tags: ['drive'],
                              })
                            }
                            title="Save to Workspace Notes"
                            className="p-1.5 rounded-lg bg-white/6 hover:bg-violet-500/20 text-slate-300 cursor-pointer"
                          >
                            <Bookmark className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenameTarget({ file, name: file.name })}
                            title="Rename file"
                            className="p-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-300 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({
                                title: 'Delete Google Drive File?',
                                description: 'This will permanently delete the selected file from your Google Drive.',
                                details: [`File: ${file.name}`, `Type: ${file.mimeType}`],
                                confirmLabel: 'Delete File',
                                destructive: true,
                                onConfirm: async () => {
                                  await deleteDriveFile(file.id);
                                  if (selectedFile?.id === file.id) {
                                    setSelectedFile(null);
                                    setFilePreview('');
                                  }
                                  setStatusNotice(`Deleted "${file.name}" from Google Drive.`);
                                  await loadDrive(driveQuery);
                                },
                              })
                            }
                            title="Delete file"
                            className="p-1.5 rounded-lg bg-white/6 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-4">
                  {/* File preview or Rename */}
                  {renameTarget && (
                    <div className="p-4 rounded-xl bg-[#090A14] border border-violet-500/30 space-y-2.5">
                      <div className="text-xs font-semibold text-white">Rename Drive File</div>
                      <input
                        type="text"
                        value={renameTarget.name}
                        onChange={(e) => setRenameTarget({ ...renameTarget, name: e.target.value })}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setRenameTarget(null)}
                          className="px-3 py-1 rounded-lg bg-white/6 text-xs text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const target = renameTarget;
                            if (!target.name.trim()) return;
                            setPendingConfirm({
                              title: 'Rename Google Drive File?',
                              description: 'Confirm renaming this file in your Google Drive.',
                              details: [`From: ${target.file.name}`, `To: ${target.name.trim()}`],
                              confirmLabel: 'Confirm Rename',
                              onConfirm: async () => {
                                await renameDriveFile(target.file.id, target.name.trim());
                                setRenameTarget(null);
                                setStatusNotice(`Renamed file to "${target.name.trim()}".`);
                                await loadDrive(driveQuery);
                              },
                            });
                          }}
                          className="px-3 py-1 rounded-lg milo-gradient-bg text-xs text-white cursor-pointer"
                        >
                          Rename
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedFile && (
                    <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 space-y-2">
                      <div className="text-xs font-semibold text-white truncate">{selectedFile.name}</div>
                      <pre className="text-[11px] text-slate-300 whitespace-pre-wrap max-h-40 overflow-y-auto font-mono">
                        {filePreview}
                      </pre>
                    </div>
                  )}

                  {/* Create new Drive Note */}
                  <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 space-y-2.5">
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Plus className="w-3.5 h-3.5 text-violet-400" />
                      <span>Create Text Note in Google Drive</span>
                    </div>
                    <input
                      type="text"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder="File name (e.g. MILO_Project_Notes.txt)"
                      className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                    />
                    <textarea
                      rows={3}
                      value={newFileContent}
                      onChange={(e) => setNewFileContent(e.target.value)}
                      placeholder="Write file contents..."
                      className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newFileName.trim() || !newFileContent.trim()) return;
                        setPendingConfirm({
                          title: 'Create File in Google Drive?',
                          description: 'MILO will upload a new plain text file to your Google Drive.',
                          details: [`File: ${newFileName.trim()}`, `Length: ${newFileContent.length} characters`],
                          confirmLabel: 'Create Drive File',
                          onConfirm: async () => {
                            await createDriveTextFile(newFileName.trim(), newFileContent);
                            setNewFileName('');
                            setNewFileContent('');
                            setStatusNotice('Created new file in Google Drive.');
                            await loadDrive(driveQuery);
                          },
                        });
                      }}
                      className="px-3.5 py-1.5 rounded-lg milo-gradient-bg text-xs text-white font-medium cursor-pointer"
                    >
                      Save to Drive
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* GMAIL TAB */}
          {activeTab === 'gmail' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <div className="flex-1 min-w-[200px] relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={gmailQuery}
                    onChange={(e) => setGmailQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && loadGmail(gmailQuery)}
                    placeholder="Search Gmail (e.g. is:unread, from:alex)..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#090A14] border border-white/10 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => loadGmail(gmailQuery)}
                  disabled={gmailLoading}
                  className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/12 text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${gmailLoading ? 'animate-spin' : ''}`} />
                  <span>Search</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCompose((v) => !v)}
                  className="px-3.5 py-2 rounded-xl milo-gradient-bg text-xs text-white font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Compose Email</span>
                </button>
              </div>

              {showCompose && (
                <div className="p-4 rounded-xl bg-[#090A14] border border-violet-500/30 space-y-2.5">
                  <div className="text-xs font-semibold text-white">New Email Draft</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="email"
                      value={composeTo}
                      onChange={(e) => setComposeTo(e.target.value)}
                      placeholder="Recipient email"
                      className="px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={composeSubject}
                      onChange={(e) => setComposeSubject(e.target.value)}
                      placeholder="Subject"
                      className="px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                    />
                  </div>
                  <textarea
                    rows={4}
                    value={composeBody}
                    onChange={(e) => setComposeBody(e.target.value)}
                    placeholder="Write your message..."
                    className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCompose(false)}
                      className="px-3 py-1.5 rounded-lg bg-white/6 text-xs text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!composeTo.trim() || !composeSubject.trim()) return;
                        setPendingConfirm({
                          title: 'Send Email via Gmail?',
                          description: 'Confirm sending this email from your connected Gmail account.',
                          details: [
                            `To: ${composeTo.trim()}`,
                            `Subject: ${composeSubject.trim()}`,
                            `Preview: ${composeBody.slice(0, 110)}`,
                          ],
                          confirmLabel: 'Send Email',
                          onConfirm: async () => {
                            await sendGmailMessage(composeTo.trim(), composeSubject.trim(), composeBody);
                            setComposeTo('');
                            setComposeSubject('');
                            setComposeBody('');
                            setShowCompose(false);
                            setStatusNotice('Email sent via Gmail.');
                            await loadGmail(gmailQuery);
                          },
                        });
                      }}
                      className="px-4 py-1.5 rounded-lg milo-gradient-bg text-xs text-white font-medium cursor-pointer"
                    >
                      Review & Send
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {messages.length === 0 && !gmailLoading && (
                    <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 text-xs text-slate-400">
                      No messages found.
                    </div>
                  )}
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`p-3.5 rounded-xl bg-[#090A14] border space-y-1.5 ${
                        selectedMsg?.id === msg.id ? 'border-violet-500/50' : 'border-white/8'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedMsg(msg)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="text-xs font-medium text-white truncate">{msg.subject}</div>
                          <div className="text-[11px] text-slate-400 truncate">{msg.from}</div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              pinWorkspaceItem({
                                sourceType: 'gmail',
                                externalId: msg.id,
                                title: msg.subject,
                                subtitle: `From: ${msg.from} — ${msg.snippet.slice(0, 120)}`,
                                tags: ['gmail'],
                              })
                            }
                            title="Save to Workspace Notes"
                            className="p-1.5 rounded-lg bg-white/6 hover:bg-violet-500/20 text-slate-300 cursor-pointer"
                          >
                            <Bookmark className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({
                                title: 'Move Email to Trash?',
                                description: 'This will move the selected email message to your Gmail Trash.',
                                details: [`Subject: ${msg.subject}`, `From: ${msg.from}`],
                                confirmLabel: 'Move to Trash',
                                destructive: true,
                                onConfirm: async () => {
                                  await trashGmailMessage(msg.id);
                                  if (selectedMsg?.id === msg.id) setSelectedMsg(null);
                                  setStatusNotice(`Moved "${msg.subject}" to Trash.`);
                                  await loadGmail(gmailQuery);
                                },
                              })
                            }
                            title="Move to Trash"
                            className="p-1.5 rounded-lg bg-white/6 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 line-clamp-2">{msg.snippet}</p>
                    </div>
                  ))}
                </div>

                <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 min-h-[200px] space-y-2">
                  {selectedMsg ? (
                    <>
                      <div className="text-sm font-semibold text-white">{selectedMsg.subject}</div>
                      <div className="text-[11px] text-slate-400">From: {selectedMsg.from}</div>
                      {selectedMsg.date && <div className="text-[11px] text-slate-500">{selectedMsg.date}</div>}
                      <pre className="pt-2 border-t border-white/8 text-xs text-slate-200 whitespace-pre-wrap max-h-64 overflow-y-auto font-sans">
                        {selectedMsg.bodyText}
                      </pre>
                    </>
                  ) : (
                    <div className="text-xs text-slate-500">Select an email on the left to read its content.</div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* CONTACTS TAB */}
          {activeTab === 'contacts' && (
            <div className="space-y-4">
              {myProfile && (
                <div className="p-3.5 rounded-xl bg-[#090A14] border border-white/8 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="text-slate-400">Your Google Profile: </span>
                    <span className="text-white font-medium">{myProfile.name}</span>
                    {myProfile.email && <span className="text-slate-400"> · {myProfile.email}</span>}
                  </div>
                  {myProfile.organization && <span className="text-slate-400">{myProfile.organization}</span>}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <div className="flex-1 min-w-[200px] relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={contactsQuery}
                    onChange={(e) => setContactsQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && loadContacts(contactsQuery)}
                    placeholder="Search Google Contacts by name or email..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#090A14] border border-white/10 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => loadContacts(contactsQuery)}
                  disabled={contactsLoading}
                  className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/12 text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${contactsLoading ? 'animate-spin' : ''}`} />
                  <span>Search</span>
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {contacts.length === 0 && !contactsLoading && (
                    <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 text-xs text-slate-400">
                      No contacts found.
                    </div>
                  )}
                  {contacts.map((c) => (
                    <div
                      key={c.resourceName}
                      className="p-3.5 rounded-xl bg-[#090A14] border border-white/8 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">{c.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {[c.email, c.phone].filter(Boolean).join(' · ') || 'No email/phone'}
                        </div>
                        {c.organization && <div className="text-[11px] text-slate-500 truncate">{c.organization}</div>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            pinWorkspaceItem({
                              sourceType: 'contacts',
                              externalId: c.resourceName,
                              title: c.name,
                              subtitle: [c.email, c.phone, c.organization].filter(Boolean).join(' · ') || 'Google Contact',
                              tags: ['contacts'],
                            })
                          }
                          title="Save to Workspace Notes"
                          className="p-1.5 rounded-lg bg-white/6 hover:bg-violet-500/20 text-slate-300 cursor-pointer"
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingContact({ contact: c, name: c.name, email: c.email, phone: c.phone })
                          }
                          title="Edit contact"
                          className="p-1.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-300 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingConfirm({
                              title: 'Delete Google Contact?',
                              description: 'This will permanently delete this contact from your Google Contacts.',
                              details: [`Name: ${c.name}`, `Email: ${c.email || 'N/A'}`],
                              confirmLabel: 'Delete Contact',
                              destructive: true,
                              onConfirm: async () => {
                                await deleteGoogleContact(c.resourceName);
                                setStatusNotice(`Deleted contact "${c.name}".`);
                                await loadContacts(contactsQuery);
                              },
                            })
                          }
                          title="Delete contact"
                          className="p-1.5 rounded-lg bg-white/6 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-4">
                  {editingContact && (
                    <div className="p-4 rounded-xl bg-[#090A14] border border-violet-500/30 space-y-2.5">
                      <div className="text-xs font-semibold text-white">Edit Contact</div>
                      <input
                        type="text"
                        value={editingContact.name}
                        onChange={(e) => setEditingContact({ ...editingContact, name: e.target.value })}
                        placeholder="Full name"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                      />
                      <input
                        type="email"
                        value={editingContact.email}
                        onChange={(e) => setEditingContact({ ...editingContact, email: e.target.value })}
                        placeholder="Email address"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                      />
                      <input
                        type="text"
                        value={editingContact.phone}
                        onChange={(e) => setEditingContact({ ...editingContact, phone: e.target.value })}
                        placeholder="Phone number"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingContact(null)}
                          className="px-3 py-1 rounded-lg bg-white/6 text-xs text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const draft = editingContact;
                            if (!draft.name.trim()) return;
                            setPendingConfirm({
                              title: 'Update Google Contact?',
                              description: 'Confirm saving these contact changes to Google Contacts.',
                              details: [`Name: ${draft.name.trim()}`, `Email: ${draft.email || 'None'}`],
                              confirmLabel: 'Save Contact',
                              onConfirm: async () => {
                                await updateGoogleContact(draft.contact, {
                                  givenName: draft.name.trim(),
                                  email: draft.email,
                                  phone: draft.phone,
                                });
                                setEditingContact(null);
                                setStatusNotice(`Updated contact "${draft.name.trim()}".`);
                                await loadContacts(contactsQuery);
                              },
                            });
                          }}
                          className="px-3 py-1 rounded-lg milo-gradient-bg text-xs text-white cursor-pointer"
                        >
                          Update
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 space-y-2.5">
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Plus className="w-3.5 h-3.5 text-violet-400" />
                      <span>Add New Contact</span>
                    </div>
                    <input
                      type="text"
                      value={newContactName}
                      onChange={(e) => setNewContactName(e.target.value)}
                      placeholder="Name"
                      className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                    />
                    <input
                      type="email"
                      value={newContactEmail}
                      onChange={(e) => setNewContactEmail(e.target.value)}
                      placeholder="Email (optional)"
                      className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={newContactPhone}
                      onChange={(e) => setNewContactPhone(e.target.value)}
                      placeholder="Phone (optional)"
                      className="w-full px-3 py-1.5 rounded-lg bg-[#101222] border border-white/10 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newContactName.trim()) return;
                        setPendingConfirm({
                          title: 'Create Google Contact?',
                          description: 'MILO will add this person to your Google Contacts.',
                          details: [
                            `Name: ${newContactName.trim()}`,
                            `Email: ${newContactEmail.trim() || 'None'}`,
                            `Phone: ${newContactPhone.trim() || 'None'}`,
                          ],
                          confirmLabel: 'Create Contact',
                          onConfirm: async () => {
                            await createGoogleContact({
                              givenName: newContactName.trim(),
                              email: newContactEmail.trim(),
                              phone: newContactPhone.trim(),
                            });
                            setNewContactName('');
                            setNewContactEmail('');
                            setNewContactPhone('');
                            setStatusNotice('Added new contact to Google Contacts.');
                            await loadContacts(contactsQuery);
                          },
                        });
                      }}
                      className="px-3.5 py-1.5 rounded-lg milo-gradient-bg text-xs text-white font-medium cursor-pointer"
                    >
                      Add Contact
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SAVED WORKSPACE NOTES TAB */}
          {activeTab === 'saved' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 space-y-3">
                <div className="text-xs font-semibold text-white">Pinned Workspace Items</div>
                {bookmarks.length === 0 ? (
                  <div className="text-xs text-slate-500">
                    Pin any Drive file, email, or contact to keep quick references synced across your devices.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {bookmarks.map((item) => (
                      <div key={item.id} className="p-3 rounded-lg bg-[#101222] border border-white/8 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-white truncate">
                            [{item.sourceType.toUpperCase()}] {item.title}
                          </div>
                          {item.subtitle && <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>}
                        </div>
                        <button
                          type="button"
                          onClick={() => user && deleteWorkspaceBookmark(user.uid, item.id)}
                          className="p-1.5 rounded-lg bg-white/6 hover:bg-rose-500/20 text-rose-300 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-4 rounded-xl bg-[#090A14] border border-white/8 space-y-3">
                <div className="text-xs font-semibold text-white">Saved Notes Archive</div>
                {cloudNotes.length === 0 ? (
                  <div className="text-xs text-slate-500">
                    Pinned Workspace items are also archived here for your account.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {cloudNotes.map((note) => (
                      <div key={note.id} className="p-3 rounded-lg bg-[#101222] border border-white/8 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-white truncate">
                            [{note.sourceType.toUpperCase()}] {note.title}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{note.summary}</div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteCloudNote(note.id);
                            await loadCloudNotesSafe();
                          }}
                          className="p-1.5 rounded-lg bg-white/6 hover:bg-rose-500/20 text-rose-300 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmActionModal
        confirmation={pendingConfirm}
        busy={confirmBusy}
        onCancel={() => setPendingConfirm(null)}
        onProceed={runConfirmedAction}
      />
    </div>
  );
};
