import { memberByName } from './config.ts';

export interface OverviewFilters {
  /** 'all', 'primores' or a member name */
  persoon: string;
  /** free-text search, '' when unset */
  q: string;
  /** first year of the decade (1990 for "1990-1999"), or null */
  decade: number | null;
  year: number | null;
}

const toInt = (v: string | null) => (v && /^\d{4}$/.test(v) ? parseInt(v, 10) : null);

/** Reads and validates the overview query string (?persoon=&q=&decennium=&jaar=). */
export function parseOverviewFilters(params: URLSearchParams): OverviewFilters {
  const raw = params.get('persoon') ?? 'all';
  const persoon = raw === 'all' || raw === 'primores' || memberByName(raw) ? raw : 'all';
  const q = (params.get('q') ?? '').trim().slice(0, 100);
  const dec = toInt(params.get('decennium'));
  return {
    persoon,
    q,
    decade: dec !== null ? Math.floor(dec / 10) * 10 : null,
    year: toInt(params.get('jaar')),
  };
}

/** Escapes % _ and \ so user input is matched literally by ILIKE. */
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

/** The decades that contain at least one of the given years, ascending. */
export const decadesOf = (years: number[]) =>
  [...new Set(years.map((y) => Math.floor(y / 10) * 10))].sort((a, b) => a - b);
