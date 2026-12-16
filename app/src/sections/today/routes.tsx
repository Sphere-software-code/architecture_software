// Today: each person's tasks and to-dos to tick, and for the owner and leads the tasks not given to anyone (a child of
// the root route). Not moved yet: the path shows a placeholder until it is written.
import type { RouteObject } from 'react-router';
import { NotMoved } from '../../ui.tsx';

export const routes: RouteObject[] = [
  { path: 'today', Component: () => <NotMoved what="Today" /> },
];
