import { MIN_YEAR, maxYear } from './config.ts';

export interface EventFields {
  date_year: number | null;
  date_month: number | null;
  date_day: number | null;
  title: string;
  description: string;
  location_name: string | null;
  location_lat: number | null;
  location_lng: number | null;
  url: string | null;
}

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v.trim() : '');
const int = (v: FormDataEntryValue | null) => {
  const s = str(v);
  return /^-?\d+$/.test(s) ? parseInt(s, 10) : null;
};
const float = (v: FormDataEntryValue | null) => {
  const s = str(v);
  const n = s === '' ? NaN : Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Parses and validates the shared event form (public submit + admin add/edit). */
export function parseEventForm(form: FormData): { fields: EventFields; errors: string[] } {
  const errors: string[] = [];
  const date_year = int(form.get('date_year'));
  const date_month = int(form.get('date_month')) || null;
  const date_day = int(form.get('date_day')) || null;
  const title = str(form.get('title'));
  const description = str(form.get('description')).slice(0, 5000);
  const location_name = str(form.get('location_name')).slice(0, 200) || null;
  let location_lat = float(form.get('location_lat'));
  let location_lng = float(form.get('location_lng'));
  let url: string | null = str(form.get('url')) || null;

  if (date_year === null || date_year < MIN_YEAR || date_year > maxYear()) {
    errors.push(`Voer een geldig jaar in (${MIN_YEAR}–${maxYear()}).`);
  }
  if (!title) errors.push('Een titel is verplicht.');
  if (title.length > 120) errors.push('De titel is te lang (maximaal 120 tekens).');
  if (date_month !== null && (date_month < 1 || date_month > 12)) errors.push('Ongeldige maand.');
  if (date_day !== null && (date_day < 1 || date_day > 31)) errors.push('Ongeldige dag.');
  if (date_year !== null && date_month !== null && date_day !== null) {
    const d = new Date(Date.UTC(date_year, date_month - 1, date_day));
    if (d.getUTCMonth() !== date_month - 1) errors.push('Deze datum bestaat niet.');
  }
  if (location_lat !== null && (location_lat < -90 || location_lat > 90)) {
    errors.push('Ongeldige breedtegraad.');
    location_lat = null;
  }
  if (location_lng !== null && (location_lng < -180 || location_lng > 180)) {
    errors.push('Ongeldige lengtegraad.');
    location_lng = null;
  }
  if (location_lat === null || location_lng === null) {
    location_lat = null;
    location_lng = null;
  }
  if (url && url.length > 500) {
    errors.push('De URL is te lang (maximaal 500 tekens).');
    url = null;
  }
  if (url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
    } catch {
      errors.push('Voer een geldige URL in (beginnend met http:// of https://).');
      url = null;
    }
  }

  return {
    fields: { date_year, date_month, date_day, title, description, location_name, location_lat, location_lng, url },
    errors,
  };
}
