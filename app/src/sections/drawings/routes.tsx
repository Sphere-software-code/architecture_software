// Drawings, revisions and files (children of /projects/:code).
import type { RouteObject } from 'react-router';
import { Drawing, drawingLoader } from './Drawing.tsx';
import { FilePage, Files, fileLoader, filesLoader } from './Files.tsx';
import { Register, registerLoader } from './Register.tsx';

export const routes: RouteObject[] = [
  { path: 'drawings', loader: registerLoader, Component: Register },
  { path: 'drawings/:id', loader: drawingLoader, Component: Drawing },
  { path: 'files', loader: filesLoader, Component: Files },
  { path: 'files/:id', loader: fileLoader, Component: FilePage },
];
