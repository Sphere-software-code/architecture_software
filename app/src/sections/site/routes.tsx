// Site visits, rooms, measurements and problems (children of /projects/:code).
// Not moved yet: each path shows a placeholder until this part is written.
import type { RouteObject } from 'react-router';
import { NotMoved } from '../../ui.tsx';

export const routes: RouteObject[] = [
  { path: 'visits', Component: () => <NotMoved what="Site visits" /> },
  { path: 'visits/:id', Component: () => <NotMoved what="Site visit" /> },
  { path: 'rooms', Component: () => <NotMoved what="Rooms" /> },
  { path: 'rooms/:id', Component: () => <NotMoved what="Room" /> },
  { path: 'measurements', Component: () => <NotMoved what="Measurements" /> },
  { path: 'problems', Component: () => <NotMoved what="Problems" /> },
];
