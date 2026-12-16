// Site visits, rooms, measurements and problems (children of /projects/:code).
import type { RouteObject } from 'react-router';
import { Visit, Visits, visitLoader, visitsLoader } from './Visits.tsx';
import { Measurements, Problems, Room, Rooms, measurementsLoader, problemsLoader, roomLoader, roomsLoader } from './Rooms.tsx';

export const routes: RouteObject[] = [
  { path: 'visits', loader: visitsLoader, Component: Visits },
  { path: 'visits/:id', loader: visitLoader, Component: Visit },
  { path: 'rooms', loader: roomsLoader, Component: Rooms },
  { path: 'rooms/:id', loader: roomLoader, Component: Room },
  { path: 'measurements', loader: measurementsLoader, Component: Measurements },
  { path: 'problems', loader: problemsLoader, Component: Problems },
];
