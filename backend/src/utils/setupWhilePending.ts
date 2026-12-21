// Setting up before approval (owner, 21 Dec 2026: "let them go inside and do all the details
// work"). An owner who chose their own login at registration can sign in while the registration
// is still pending, but only to set up the hotel: details and printer settings, tables, menu
// (categories, dishes, add-ons, kitchen stations) and dish photos. Everything else — orders,
// bills, payments, reports, staff logins, messages, AI tools — opens after approval.
// Pure — tested in test/regression/setupWhilePending.test.ts.

const OPEN: { prefix: string; exact?: boolean; methods?: string[] }[] = [
  { prefix: '/api/settings', exact: true, methods: ['GET', 'PUT'] },
  { prefix: '/api/settings/reset-fields', exact: true, methods: ['POST'] },
  { prefix: '/api/tables' },
  { prefix: '/api/categories' },
  { prefix: '/api/products' },
  { prefix: '/api/modifiers' },
  { prefix: '/api/kitchen-stations' },
  { prefix: '/api/uploads/image', exact: true, methods: ['POST'] },
];

export const PENDING_SETUP_MESSAGE =
  'This opens after your registration is approved. Meanwhile you can set up your hotel details, tables and menu.';

/** May a hotel admin whose registration is pending make this request? */
export function openWhilePending(method: string, originalUrl: string): boolean {
  const path = (originalUrl.split('?')[0] || '/').replace(/\/+$/, '') || '/';
  const m = method.toUpperCase();
  return OPEN.some(o =>
    (o.exact ? path === o.prefix : path === o.prefix || path.startsWith(`${o.prefix}/`))
    && (!o.methods || o.methods.includes(m)));
}
