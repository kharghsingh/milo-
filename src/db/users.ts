import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users, workspaceSyncNotes } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string | null) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName || null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName || null,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Cloud SQL getOrCreateUser failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listCloudNotesForUser(uid: string) {
  try {
    return await db
      .select({
        id: workspaceSyncNotes.id,
        sourceType: workspaceSyncNotes.sourceType,
        externalId: workspaceSyncNotes.externalId,
        title: workspaceSyncNotes.title,
        summary: workspaceSyncNotes.summary,
        createdAt: workspaceSyncNotes.createdAt,
      })
      .from(workspaceSyncNotes)
      .innerJoin(users, eq(workspaceSyncNotes.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(workspaceSyncNotes.createdAt))
      .limit(50);
  } catch (error) {
    console.error('Cloud SQL listCloudNotesForUser failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createCloudNoteForUser(
  uid: string,
  email: string,
  displayName: string | undefined,
  input: {
    sourceType: 'drive' | 'gmail' | 'contacts' | 'milo';
    externalId: string;
    title: string;
    summary: string;
  }
) {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    const inserted = await db
      .insert(workspaceSyncNotes)
      .values({
        userId: user.id,
        sourceType: input.sourceType,
        externalId: input.externalId,
        title: input.title,
        summary: input.summary,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Cloud SQL createCloudNoteForUser failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteCloudNoteForUser(uid: string, noteId: number) {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (!user) return false;
    const deleted = await db
      .delete(workspaceSyncNotes)
      .where(and(eq(workspaceSyncNotes.id, noteId), eq(workspaceSyncNotes.userId, user.id)))
      .returning();
    return deleted.length > 0;
  } catch (error) {
    console.error('Cloud SQL deleteCloudNoteForUser failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
