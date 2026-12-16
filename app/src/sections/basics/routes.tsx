// A project's Overview, Team, Stages, edit, and Vendors on tasks (children of /projects/:code).
// Not moved yet: each path shows a placeholder until this part is written.
import type { RouteObject } from 'react-router';
import { NotMoved } from '../../ui.tsx';

export const routes: RouteObject[] = [
  { index: true, Component: () => <NotMoved what="Overview" /> },
  { path: 'team', Component: () => <NotMoved what="Team" /> },
  { path: 'stages', Component: () => <NotMoved what="Stages" /> },
  { path: 'edit', Component: () => <NotMoved what="Edit project" /> },
  { path: 'vendors', Component: () => <NotMoved what="Vendors" /> },
];
