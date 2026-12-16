// Drawings, revisions and files (children of /projects/:code).
// Not moved yet: each path shows a placeholder until this part is written.
import type { RouteObject } from 'react-router';
import { NotMoved } from '../../ui.tsx';

export const routes: RouteObject[] = [
  { path: 'drawings', Component: () => <NotMoved what="Drawings" /> },
  { path: 'drawings/:id', Component: () => <NotMoved what="Drawing" /> },
  { path: 'files', Component: () => <NotMoved what="Files" /> },
  { path: 'files/:id', Component: () => <NotMoved what="File" /> },
];
