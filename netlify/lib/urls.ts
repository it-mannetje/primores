// Endpoint name -> path pattern. Mirrors the old Flask endpoint names so the
// templates' url_for() calls keep working unchanged.
export const URLS: Record<string, string> = {
  index: '/',
  overzicht: '/overzicht',
  api_events: '/api/events',
  kaart: '/kaart',
  galerij: '/galerij',
  inzenden: '/inzenden',
  submit_primores: '/inzenden/primores',
  submit: '/inzenden/:person_name',
  uploaded_file: '/uploads/:filename',
  admin_login: '/admin/login',
  admin_auth: '/admin/auth/:token',
  admin_logout: '/admin/logout',
  admin: '/admin',
  admin_approve: '/admin/approve/:eid',
  admin_reject: '/admin/reject/:eid',
  admin_delete: '/admin/delete/:eid',
  admin_upload_profile: '/admin/profiles/upload/:person_name',
  admin_delete_profile: '/admin/profiles/delete/:person_name',
  admin_edit_approved: '/admin/approved/edit/:eid',
  admin_add_primores: '/admin/primores/add',
  admin_edit_primores: '/admin/primores/edit/:eid',
  admin_users_add: '/admin/users/add',
  admin_users_edit: '/admin/users/edit/:uid',
  admin_users_delete: '/admin/users/delete/:uid',
};

export function urlFor(endpoint: string, params: Record<string, unknown> = {}): string {
  const rest: Record<string, unknown> = { ...params };
  delete rest.__keywords; // nunjucks marks keyword-argument objects
  if (endpoint === 'static') return '/static/' + String(rest.filename ?? '');
  const pattern = URLS[endpoint];
  if (!pattern) throw new Error(`Unknown endpoint: ${endpoint}`);
  const path = pattern.replace(/:(\w+)/g, (_, key: string) => {
    const v = rest[key];
    delete rest[key];
    return encodeURIComponent(String(v));
  });
  const qs = new URLSearchParams(
    Object.entries(rest)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)] as [string, string]),
  ).toString();
  return qs ? `${path}?${qs}` : path;
}
