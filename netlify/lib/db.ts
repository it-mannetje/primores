import { getDatabase } from '@netlify/database';

export const db = getDatabase();

export interface EventRow {
  id: number;
  person_name: string | null;
  date_year: number;
  date_month: number | null;
  date_day: number | null;
  title: string;
  description: string | null;
  photo_filename: string | null;
  submitted_at: string;
  approved: boolean;
  is_primores: boolean;
  location_name: string | null;
  location_lat: number | null;
  location_lng: number | null;
  url: string | null;
}

export interface UserRow {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'superuser' | 'user';
  created_at: string;
}

const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

// Templates print submitted_at / created_at as plain 'YYYY-MM-DD'.
export const normEvents = (rows: unknown[]) =>
  (rows as EventRow[]).map((r) => ({ ...r, submitted_at: day(r.submitted_at) }));
export const normUsers = (rows: unknown[]) =>
  (rows as UserRow[]).map((r) => ({ ...r, created_at: day(r.created_at) }));
