// Today, People and the vendor list: top-level screens (children of the root route).
// Not moved yet: each path shows a placeholder until this part is written.
import type { RouteObject } from 'react-router';
import { NotMoved } from '../../ui.tsx';

export const routes: RouteObject[] = [
  { path: 'today', Component: () => <NotMoved what="Today" /> },
  { path: 'people', Component: () => <NotMoved what="People" /> },
  { path: 'people/:id', Component: () => <NotMoved what="Person" /> },
  { path: 'vendors', Component: () => <NotMoved what="Vendors" /> },
  { path: 'vendors/:id', Component: () => <NotMoved what="Vendor" /> },
];
