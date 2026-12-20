export type Role = 'admin' | 'superuser' | 'user';

export const ROLES: Role[] = ['admin', 'superuser', 'user'];

export const MEMBERS = [
  { name: 'Bart', color: '#e67e22' },
  { name: 'Bas', color: '#3498db' },
  { name: 'Eric', color: '#9b59b6' },
  { name: 'Gert', color: '#00cec9' },
  { name: 'Glenn', color: '#27ae60' },
  { name: 'Jeroen D', color: '#e74c3c' },
  { name: 'Jeroen R', color: '#d63031' },
  { name: 'Lutze', color: '#f0a500' },
  { name: 'Marcel', color: '#d35400' },
  { name: 'Onno', color: '#00b894' },
  { name: 'Paul', color: '#6c5ce7' },
  { name: 'Peter', color: '#0984e3' },
  { name: 'Robert-Jan', color: '#2980b9' },
  { name: 'Robin', color: '#a29bfe' },
];

export const memberByName = (name?: string | null) =>
  MEMBERS.find((m) => m.name === name) ?? null;

export const MIN_YEAR = 1940;
/** Upcoming events are allowed a few years ahead; the timeline range follows the data. */
export const maxYear = () => new Date().getFullYear() + 5;

export const ALLOWED_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif']);

export const env = (key: string): string | undefined => {
  const v = Netlify.env.get(key);
  return v === undefined || v === '' ? undefined : v;
};
