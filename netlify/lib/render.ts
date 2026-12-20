import nunjucks from 'nunjucks';
import { templates } from './templates.gen.ts';
import { MEMBERS, memberByName, maxYear } from './config.ts';
import { urlFor } from './urls.ts';
import type { RequestState } from './session.ts';

const loader = {
  getSource(name: string) {
    const src = templates[name];
    return src === undefined ? (null as never) : { src, path: name, noCache: false };
  },
};

const env = new nunjucks.Environment(loader, { autoescape: true, trimBlocks: false });

// {{ value | tojson }} — safe to embed inside <script> blocks.
env.addFilter('tojson', (value: unknown) =>
  (nunjucks as unknown as { runtime: { markSafe(s: string): unknown } }).runtime.markSafe(
    JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026'),
  ),
);

export interface CurrentUser {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'superuser' | 'user';
}

/** Lets templates use both member_photos.get(name) and member_photos[name]. */
export function photoMap(photos: Record<string, string>) {
  const proto = { get(this: Record<string, string>, key: string) { return this[key]; } };
  return Object.assign(Object.create(proto), photos);
}

export function render(
  template: string,
  ctx: Record<string, unknown>,
  opts: { state: RequestState; endpoint: string; memberPhotos: Record<string, string>; user: CurrentUser | null },
): string {
  return env.render(template, {
    members: MEMBERS,
    max_year: maxYear(),
    ...ctx,
    member_by_name: memberByName,
    member_photos: photoMap(opts.memberPhotos),
    current_user: opts.user,
    request: { endpoint: opts.endpoint },
    url_for: urlFor,
    get_flashed_messages: () => opts.state.takeFlashes(),
  });
}
