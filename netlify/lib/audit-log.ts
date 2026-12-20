import { db } from './db.ts';

export interface AuditInput {
  userId: number | null;
  /** Email of the user, or 'bezoeker' for public submissions. */
  actor: string;
  action: string;
  entity: 'event' | 'profile' | 'user' | 'login';
  entityId?: number | null;
  summary: string;
  details?: unknown;
}

/** Writes one audit line. Never throws: a failing log must not break the action being logged. */
export async function writeAudit(a: AuditInput): Promise<void> {
  try {
    await db.sql`INSERT INTO audit_log (user_id, actor, action, entity, entity_id, summary, details)
      VALUES (${a.userId}, ${a.actor}, ${a.action}, ${a.entity}, ${a.entityId ?? null}, ${a.summary.slice(0, 500)},
        ${a.details === undefined ? null : JSON.stringify(a.details)}::jsonb)`;
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}
