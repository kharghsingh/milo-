import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db, saveDigitalTwin } from './db.ts';

const SESSION_SECRET = process.env.MILO_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface AuthRow {
  owner_name: string;
  passcode_hash: string;
  passcode_salt: string;
  claimed_at: string;
}

function getAuthRow(): AuthRow | null {
  const row = db.prepare('SELECT owner_name, passcode_hash, passcode_salt, claimed_at FROM owner_auth WHERE id = 1').get() as
    | AuthRow
    | undefined;
  return row ?? null;
}

function hashPasscode(passcode: string, saltHex: string): string {
  return crypto.scryptSync(passcode, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function issueSessionToken(ownerName: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'milo_owner',
      name: ownerName,
      exp: Date.now() + SESSION_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): { valid: boolean; ownerName?: string } {
  if (!token) return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!safeCompare(sig, expectedSig)) return { valid: false };
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub: string;
      name: string;
      exp: number;
    };
    if (decoded.sub !== 'milo_owner' || decoded.exp < Date.now()) {
      return { valid: false };
    }
    return { valid: true, ownerName: decoded.name };
  } catch {
    return { valid: false };
  }
}

export function getAuthStatus(req: Request) {
  const envPasscode = (process.env.MILO_OWNER_PASSCODE || '').trim();
  const row = getAuthRow();
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const verified = verifySessionToken(token);

  return {
    initialized: Boolean(envPasscode || row),
    envOverride: Boolean(envPasscode),
    ownerName: row?.owner_name || 'Owner',
    authenticated: verified.valid,
  };
}

export function claimOwnerAccess(ownerName: string, passcode: string): { ok: boolean; error?: string; token?: string } {
  const envPasscode = (process.env.MILO_OWNER_PASSCODE || '').trim();
  if (envPasscode) {
    return { ok: false, error: 'Owner passcode is managed by environment secret.' };
  }
  const existing = getAuthRow();
  if (existing) {
    return { ok: false, error: 'Owner workspace has already been claimed. Please sign in.' };
  }
  if (!passcode || passcode.length < 4) {
    return { ok: false, error: 'Passcode must be at least 4 characters.' };
  }
  const cleanName = ownerName.trim() || 'Owner';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPasscode(passcode, salt);
  db.prepare(
    'INSERT INTO owner_auth (id, owner_name, passcode_hash, passcode_salt, claimed_at) VALUES (1, ?, ?, ?, ?)'
  ).run(cleanName, hash, salt, new Date().toISOString());

  saveDigitalTwin({ ownerName: cleanName });
  return { ok: true, token: issueSessionToken(cleanName) };
}

export function loginOwner(passcode: string): { ok: boolean; error?: string; token?: string; ownerName?: string } {
  const envPasscode = (process.env.MILO_OWNER_PASSCODE || '').trim();
  const row = getAuthRow();

  if (envPasscode) {
    if (!safeCompare(passcode, envPasscode)) {
      return { ok: false, error: 'Invalid owner passcode.' };
    }
    const name = row?.owner_name || 'Owner';
    return { ok: true, token: issueSessionToken(name), ownerName: name };
  }

  if (!row) {
    return { ok: false, error: 'Workspace not claimed yet.' };
  }
  const computed = hashPasscode(passcode, row.passcode_salt);
  if (!safeCompare(computed, row.passcode_hash)) {
    return { ok: false, error: 'Invalid owner passcode.' };
  }
  return { ok: true, token: issueSessionToken(row.owner_name), ownerName: row.owner_name };
}

export function changeOwnerPasscode(currentPasscode: string, newPasscode: string): { ok: boolean; error?: string } {
  const envPasscode = (process.env.MILO_OWNER_PASSCODE || '').trim();
  if (envPasscode) {
    return { ok: false, error: 'Cannot change passcode while MILO_OWNER_PASSCODE environment variable is active.' };
  }
  const row = getAuthRow();
  if (!row) {
    return { ok: false, error: 'Owner workspace is not initialized.' };
  }
  const computed = hashPasscode(currentPasscode, row.passcode_salt);
  if (!safeCompare(computed, row.passcode_hash)) {
    return { ok: false, error: 'Current passcode is incorrect.' };
  }
  if (!newPasscode || newPasscode.length < 4) {
    return { ok: false, error: 'New passcode must be at least 4 characters.' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPasscode(newPasscode, salt);
  db.prepare('UPDATE owner_auth SET passcode_hash = ?, passcode_salt = ? WHERE id = 1').run(hash, salt);
  return { ok: true };
}

export function requireOwner(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const verified = verifySessionToken(token);
  if (!verified.valid) {
    res.status(401).json({ error: 'Owner authentication required.' });
    return;
  }
  next();
}
