// Tasks: the board and list, and one task's page (children of /projects/:code).
import type { RouteObject } from 'react-router';
import { sameData } from './act.ts';
import { Board, boardLoader } from './Board.tsx';
import { TaskPage, taskLoader } from './Task.tsx';

export const routes: RouteObject[] = [
  { path: 'tasks', loader: boardLoader, shouldRevalidate: sameData, Component: Board },
  { path: 'tasks/:no', loader: taskLoader, shouldRevalidate: sameData, Component: TaskPage },
];
