// The React app: every screen of the site. The server (web/spa.ts) answers every screen address with the same page,
// and this router draws the screen; data comes from /api (web/api.ts).
//
// Each part of the app keeps its routes in its own file (sections/*/routes.tsx), so parts can be written side by side.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, redirect } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Shell, shellLoader } from './Shell.tsx';
import { ProjectLayout, projectLoader } from './ProjectLayout.tsx';
import { Projects, projectsLoader, projectsRevalidate } from './pages/Projects.tsx';
import { RouteError, Title } from './ui.tsx';
import { routes as today } from './sections/today/routes.tsx';
import { routes as peopleVendors, projectRoutes as projectVendors } from './sections/people-vendors/routes.tsx';
import { routes as basics } from './sections/basics/routes.tsx';
import { routes as site } from './sections/site/routes.tsx';
import { routes as tasks } from './sections/tasks/routes.tsx';
import { routes as drawings } from './sections/drawings/routes.tsx';
import { routes as approvals } from './sections/approvals/routes.tsx';

const NotFound = () => <><Title>Page not found</Title><h1>Page not found</h1><p className="text-muted">There is no page at this address.</p><p><a href="/today">Go to Today</a></p></>;

const router = createBrowserRouter([
  {
    id: 'root', path: '/', loader: shellLoader, Component: Shell, ErrorBoundary: RouteError, HydrateFallback: () => null,
    children: [{
      ErrorBoundary: RouteError,
      children: [
        { index: true, loader: () => redirect('/today') },
        { path: 'projects', loader: projectsLoader, shouldRevalidate: projectsRevalidate, Component: Projects },
        ...today,
        ...peopleVendors,
        { id: 'project', path: 'projects/:code', loader: projectLoader, Component: ProjectLayout, ErrorBoundary: RouteError,
          children: [{ ErrorBoundary: RouteError, children: [...basics, ...site, ...tasks, ...projectVendors, ...drawings, ...approvals] }] },
        { path: '*', Component: NotFound },
      ],
    }],
  },
]);

createRoot(document.getElementById('root')!).render(<StrictMode><RouterProvider router={router} /></StrictMode>);
