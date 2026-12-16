// A project's Overview, Team, Stages and edit page (children of /projects/:code).
import type { RouteObject } from 'react-router';
import { EditProject, editLoader } from './Edit.tsx';
import { Overview, overviewLoader } from './Overview.tsx';
import { Stages, stagesLoader } from './Stages.tsx';
import { Team, teamLoader } from './Team.tsx';

export const routes: RouteObject[] = [
  { index: true, loader: overviewLoader, Component: Overview },
  { path: 'team', loader: teamLoader, Component: Team },
  { path: 'stages', loader: stagesLoader, Component: Stages },
  { path: 'edit', loader: editLoader, Component: EditProject },
];