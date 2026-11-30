import { getAccessToken, getFirebaseIdToken } from './firebase';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  bodyText: string;
}

export interface GoogleContactItem {
  resourceName: string;
  etag?: string;
  name: string;
  email: string;
  phone: string;
  organization: string;
}

export interface CloudSqlNoteItem {
  id: number;
  sourceType: 'drive' | 'gmail' | 'contacts' | 'milo';
  externalId: string;
  title: string;
  summary: string;
  createdAt: string;
}

async function requireToken(): Promise<string> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Google sign-in required to access Workspace data.');
  }
  return token;
}

async function workspaceJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await requireToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const msg =
      (errBody as { error?: { message?: string } })?.error?.message ||
      `Google Workspace request failed (${res.status})`;
    throw new Error(msg);
  }
  if (res.status === 204) return {} as T;
  return (await res.json()) as T;
}

// ---- Google Drive API v3 ----
export async function listDriveFiles(searchQuery = ''): Promise<DriveFileItem[]> {
  const params = new URLSearchParams({
    pageSize: '20',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
  });
  const trimmed = searchQuery.trim();
  if (trimmed) {
    const safe = trimmed.replace(/'/g, "\\'");
    params.set('q', `trashed = false and name contains '${safe}'`);
  } else {
    params.set('q', 'trashed = false');
  }
  const data = await workspaceJson<{ files?: DriveFileItem[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  return data.files || [];
}

export async function readDriveFilePreview(file: DriveFileItem): Promise<string> {
  const token = await requireToken();
  const isGoogleDoc = file.mimeType === 'application/vnd.google-apps.document';
  const isGoogleSheet = file.mimeType === 'application/vnd.google-apps.spreadsheet';
  const url = isGoogleDoc
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain`
    : isGoogleSheet
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/csv`
      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Could not preview file (${res.status}). Binary files can be opened directly in Drive.`);
  }
  const text = await res.text();
  return text.slice(0, 6000);
}

export async function createDriveTextFile(name: string, content: string): Promise<DriveFileItem> {
  const token = await requireToken();
  const boundary = `milo_boundary_${Date.now()}`;
  const metadata = JSON.stringify({ name: name.trim(), mimeType: 'text/plain' });
  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: text/plain; charset=UTF-8\r\n\r\n' +
    `${content}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: { message?: string } })?.error?.message || `Drive upload failed (${res.status})`);
  }
  return (await res.json()) as DriveFileItem;
}

export async function renameDriveFile(fileId: string, newName: string): Promise<DriveFileItem> {
  return workspaceJson<DriveFileItem>(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,webViewLink`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  await workspaceJson<unknown>(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

// ---- Gmail API v1 ----
function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface GmailPayloadPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
}

function extractPlainTextBody(payload?: GmailPayloadPart): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    try {
      return decodeBase64Url(payload.body.data);
    } catch {
      return '';
    }
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const found = extractPlainTextBody(part);
      if (found) return found;
    }
  }
  if (payload.body?.data) {
    try {
      return decodeBase64Url(payload.body.data);
    } catch {
      return '';
    }
  }
  return '';
}

export async function listGmailMessages(searchQuery = ''): Promise<GmailMessageSummary[]> {
  const params = new URLSearchParams({ maxResults: '12' });
  if (searchQuery.trim()) params.set('q', searchQuery.trim());
  const listRes = await workspaceJson<{ messages?: Array<{ id: string; threadId: string }> }>(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`
  );
  const refs = listRes.messages || [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.slice(0, 12).map((ref) =>
      workspaceJson<{
        id: string;
        threadId: string;
        snippet?: string;
        payload?: GmailPayloadPart & { headers?: Array<{ name: string; value: string }> };
      }>(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=full`)
    )
  );

  return details.map((msg) => {
    const headers = msg.payload?.headers || [];
    const getHeader = (name: string) =>
      headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
    return {
      id: msg.id,
      threadId: msg.threadId,
      subject: getHeader('Subject') || '(No Subject)',
      from: getHeader('From') || 'Unknown sender',
      date: getHeader('Date') || '',
      snippet: msg.snippet || '',
      bodyText: extractPlainTextBody(msg.payload) || msg.snippet || '',
    };
  });
}

export async function sendGmailMessage(to: string, subject: string, body: string): Promise<{ id: string }> {
  const cleanTo = to.replace(/[\r\n]/g, '').trim();
  const cleanSubject = subject.replace(/[\r\n]/g, '').trim();
  const rawMessage = [`To: ${cleanTo}`, `Subject: ${cleanSubject}`, 'Content-Type: text/plain; charset="UTF-8"', '', body].join(
    '\r\n'
  );
  return workspaceJson<{ id: string }>('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: encodeBase64Url(rawMessage) }),
  });
}

export async function trashGmailMessage(messageId: string): Promise<void> {
  await workspaceJson<unknown>(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/trash`,
    { method: 'POST' }
  );
}

// ---- Google People / Contacts API v1 ----
interface RawPerson {
  resourceName: string;
  etag?: string;
  names?: Array<{ displayName?: string; givenName?: string; familyName?: string }>;
  emailAddresses?: Array<{ value?: string }>;
  phoneNumbers?: Array<{ value?: string }>;
  organizations?: Array<{ name?: string; title?: string }>;
}

function mapPerson(person: RawPerson): GoogleContactItem {
  const org = person.organizations?.[0];
  return {
    resourceName: person.resourceName,
    etag: person.etag,
    name: person.names?.[0]?.displayName || 'Unnamed Contact',
    email: person.emailAddresses?.[0]?.value || '',
    phone: person.phoneNumbers?.[0]?.value || '',
    organization: org ? [org.title, org.name].filter(Boolean).join(' · ') : '',
  };
}

export async function getMyGoogleProfile(): Promise<GoogleContactItem> {
  const person = await workspaceJson<RawPerson>(
    'https://people.googleapis.com/v1/people/me?personFields=names,emailAddresses,phoneNumbers,organizations'
  );
  return mapPerson(person);
}

export async function listGoogleContacts(searchQuery = ''): Promise<GoogleContactItem[]> {
  const q = searchQuery.trim();
  if (q) {
    const res = await workspaceJson<{ results?: Array<{ person?: RawPerson }> }>(
      `https://people.googleapis.com/v1/people:searchContacts?query=${encodeURIComponent(q)}&readMask=names,emailAddresses,phoneNumbers,organizations&pageSize=25`
    );
    return (res.results || []).map((r) => r.person).filter((p): p is RawPerson => Boolean(p)).map(mapPerson);
  }
  const res = await workspaceJson<{ connections?: RawPerson[] }>(
    'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations&pageSize=30&sortOrder=LAST_MODIFIED_DESCENDING'
  );
  return (res.connections || []).map(mapPerson);
}

export async function createGoogleContact(input: {
  givenName: string;
  familyName?: string;
  email?: string;
  phone?: string;
}): Promise<GoogleContactItem> {
  const body: Record<string, unknown> = {
    names: [{ givenName: input.givenName.trim(), familyName: input.familyName?.trim() || '' }],
  };
  if (input.email?.trim()) body.emailAddresses = [{ value: input.email.trim() }];
  if (input.phone?.trim()) body.phoneNumbers = [{ value: input.phone.trim() }];

  const created = await workspaceJson<RawPerson>(
    'https://people.googleapis.com/v1/people:createContact?personFields=names,emailAddresses,phoneNumbers,organizations',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return mapPerson(created);
}

export async function updateGoogleContact(
  contact: GoogleContactItem,
  updates: { givenName: string; email?: string; phone?: string }
): Promise<GoogleContactItem> {
  if (!contact.etag) {
    throw new Error('Contact version metadata is missing; refresh contacts first.');
  }
  const body: Record<string, unknown> = {
    etag: contact.etag,
    names: [{ givenName: updates.givenName.trim() }],
    emailAddresses: updates.email?.trim() ? [{ value: updates.email.trim() }] : [],
    phoneNumbers: updates.phone?.trim() ? [{ value: updates.phone.trim() }] : [],
  };
  const updated = await workspaceJson<RawPerson>(
    `https://people.googleapis.com/v1/${contact.resourceName}:updateContact?updatePersonFields=names,emailAddresses,phoneNumbers&personFields=names,emailAddresses,phoneNumbers,organizations`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return mapPerson(updated);
}

export async function deleteGoogleContact(resourceName: string): Promise<void> {
  await workspaceJson<unknown>(`https://people.googleapis.com/v1/${resourceName}:deleteContact`, {
    method: 'DELETE',
  });
}

// ---- Cloud SQL Sync Client (Firebase ID Token Protected) ----
async function cloudSqlFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const idToken = await getFirebaseIdToken();
  if (!idToken) throw new Error('Sign in with Google to sync with Cloud SQL.');
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Cloud sync error (${res.status})`);
  }
  return data as T;
}

export async function syncCloudMe() {
  return cloudSqlFetch<{ user: { id: number; uid: string; email: string; displayName: string | null } }>('/api/cloud/me');
}

export async function listCloudNotes(): Promise<CloudSqlNoteItem[]> {
  const res = await cloudSqlFetch<{ notes: CloudSqlNoteItem[] }>('/api/cloud/notes');
  return res.notes || [];
}

export async function createCloudNote(input: {
  sourceType: 'drive' | 'gmail' | 'contacts' | 'milo';
  externalId: string;
  title: string;
  summary: string;
}): Promise<CloudSqlNoteItem> {
  const res = await cloudSqlFetch<{ note: CloudSqlNoteItem }>('/api/cloud/notes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.note;
}

export async function deleteCloudNote(noteId: number): Promise<void> {
  await cloudSqlFetch<{ ok: boolean }>(`/api/cloud/notes/${noteId}`, { method: 'DELETE' });
}
