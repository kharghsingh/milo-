import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const workspaceSyncNotes = pgTable('workspace_sync_notes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  sourceType: text('source_type').notNull(), // 'drive' | 'gmail' | 'contacts' | 'milo'
  externalId: text('external_id').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  workspaceSyncNotes: many(workspaceSyncNotes),
}));

export const workspaceSyncNotesRelations = relations(workspaceSyncNotes, ({ one }) => ({
  author: one(users, {
    fields: [workspaceSyncNotes.userId],
    references: [users.id],
  }),
}));
