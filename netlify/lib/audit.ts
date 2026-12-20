/** Dutch labels for the log view. */
export const ACTION_LABELS: Record<string, string> = {
  'event.submit': 'Bijdrage ingezonden',
  'event.add': 'Evenement toegevoegd',
  'event.edit': 'Evenement bewerkt',
  'event.approve': 'Bijdrage goedgekeurd',
  'event.reject': 'Bijdrage afgewezen',
  'event.delete': 'Evenement verwijderd',
  'profile.upload': 'Profielfoto bijgewerkt',
  'profile.delete': 'Profielfoto verwijderd',
  'user.add': 'Gebruiker toegevoegd',
  'user.edit': 'Gebruiker gewijzigd',
  'user.delete': 'Gebruiker verwijderd',
  'login': 'Ingelogd',
};

/** Dutch field names for the "before → after" list. */
export const FIELD_LABELS: Record<string, string> = {
  title: 'Titel',
  description: 'Beschrijving',
  date: 'Datum',
  location_name: 'Locatie',
  location: 'Coördinaten',
  url: 'URL',
  person_name: 'Toegewezen aan',
  approved: 'Goedgekeurd',
  photos: "Foto's",
  name: 'Naam',
  role: 'Rol',
};

const clip = (v: unknown, max = 300): string => {
  const s = v === null || v === undefined || v === '' ? '—' : String(v);
  return s.length > max ? s.slice(0, max) + '…' : s;
};

export type Changes = Record<string, [string, string]>;

/** Compares two flat records and returns only the fields that differ, as readable strings. */
export function diffFields(before: Record<string, unknown>, after: Record<string, unknown>): Changes {
  const out: Changes = {};
  for (const key of Object.keys(after)) {
    const a = clip(before[key]);
    const b = clip(after[key]);
    if (a !== b) out[key] = [a, b];
  }
  return out;
}

/** "12 mrt 1998"-style date from year/month/day parts, for the log. */
export const dateText = (y: number | null, m: number | null, d: number | null) =>
  [d, m ? String(m).padStart(2, '0') : null, y].filter((x) => x !== null && x !== undefined).join('-');
