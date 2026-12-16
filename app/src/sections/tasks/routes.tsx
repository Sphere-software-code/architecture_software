// Tasks: the board and list, and one task's page (children of /projects/:code).
// Not moved yet: each path shows a placeholder until this part is written.
import type { RouteObject } from 'react-router';
import { NotMoved } from '../../ui.tsx';

export const routes: RouteObject[] = [
  { path: 'tasks', Component: () => <NotMoved what="Tasks" /> },
  { path: 'tasks/:no', Component: () => <NotMoved what="Task" /> },
];
