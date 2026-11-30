import fs from 'node:fs';
import path from 'node:path';
import type { WorkspaceFileItem } from '../types.ts';

const WORKSPACE_ROOT = path.resolve(process.cwd(), 'data', 'milo_workspace');

function ensureWorkspaceRoot() {
  if (!fs.existsSync(WORKSPACE_ROOT)) {
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
  }
}

export function resolveSafeWorkspacePath(relativePath: string): string {
  ensureWorkspaceRoot();
  const cleanRel = relativePath.replace(/^\/+/, '').trim();
  if (!cleanRel) {
    throw new Error('File path cannot be empty.');
  }
  const resolved = path.resolve(WORKSPACE_ROOT, cleanRel);
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Access denied: path escapes MILO workspace sandbox.');
  }
  return resolved;
}

export function writeWorkspaceFile(relativePath: string, content: string): WorkspaceFileItem & { verified: boolean } {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
  const stat = fs.statSync(fullPath);
  const readBack = fs.readFileSync(fullPath, 'utf8');
  return {
    relativePath: path.relative(WORKSPACE_ROOT, fullPath),
    size: stat.size,
    updatedAt: stat.mtime.toISOString(),
    verified: readBack === content,
  };
}

export function readWorkspaceFile(relativePath: string): { relativePath: string; content: string; size: number } {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error('Workspace file not found.');
  }
  const content = fs.readFileSync(fullPath, 'utf8');
  return {
    relativePath: path.relative(WORKSPACE_ROOT, fullPath),
    content,
    size: Buffer.byteLength(content, 'utf8'),
  };
}

export function deleteWorkspaceFile(relativePath: string): boolean {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return false;
  fs.unlinkSync(fullPath);
  return true;
}

export function listWorkspaceFiles(): WorkspaceFileItem[] {
  ensureWorkspaceRoot();
  const items: WorkspaceFileItem[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const stat = fs.statSync(full);
        items.push({
          relativePath: path.relative(WORKSPACE_ROOT, full),
          size: stat.size,
          updatedAt: stat.mtime.toISOString(),
        });
      }
    }
  }
  walk(WORKSPACE_ROOT);
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
