// People and the vendor list (children of the root route), and a project's Vendors tab (a child of /projects/:code).
// Not moved yet: each path shows a placeholder until this part is written.
import type { RouteObject } from 'react-router';
import { NotMoved } from '../../ui.tsx';

export const routes: RouteObject[] = [
  { path: 'people', Component: () => <NotMoved what="People" /> },
  { path: 'people/:id', Component: () => <NotMoved what="Person" /> },
  { path: 'vendors', Component: () => <NotMoved what="Vendors" /> },
  { path: 'vendors/:id', Component: () => <NotMoved what="Vendor" /> },
];

/** Under /projects/:code. */
export const projectRoutes: RouteObject[] = [
  { path: 'vendors', Component: () => <NotMoved what="Vendors" /> },
];
