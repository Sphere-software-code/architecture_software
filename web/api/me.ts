// Who is signed in: their name, role and what the role may see and change (web/shared.ts ACCESS), and how many of their
// tasks and to-dos are open (the number on Today in the menu).
import type { Hono } from 'hono';
import type { ApiDeps } from '../api.ts';
import { current } from '../access.ts';

export function meApi(api: Hono, _deps: ApiDeps): void {
  api.get('/me', (c) => {
    const ctx = current()!;
    return c.json({ me: { id: ctx.me.id, full_name: ctx.me.full_name, role: ctx.me.role }, access: ctx.access, today: ctx.counts?.today ?? 0 });
  });
}
