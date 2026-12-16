// Messages between people on a project (child of /projects/:code). The task page shows its own part of them.
import type { RouteObject } from 'react-router';
import { Messages, messagesLoader } from './Messages.tsx';

export const routes: RouteObject[] = [
  { path: 'messages', loader: messagesLoader, Component: Messages },
];
