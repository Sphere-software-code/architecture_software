// Approvals (a child of /projects/:code).
import type { RouteObject } from 'react-router';
import { Approvals, approvalsLoader } from './Approvals.tsx';

export const routes: RouteObject[] = [
  { path: 'approvals', loader: approvalsLoader, Component: Approvals },
];
