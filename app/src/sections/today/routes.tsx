// Today: each person's tasks and to-dos to tick, and for the owner and leads the tasks not given to anyone (a child of
// the root route).
import type { RouteObject } from 'react-router';
import { sameData } from '../tasks/act.ts';
import { Today, todayLoader } from './Today.tsx';

export const routes: RouteObject[] = [
  { path: 'today', loader: todayLoader, shouldRevalidate: sameData, Component: Today },
];
