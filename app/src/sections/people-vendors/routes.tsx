// People and the vendor list (children of the root route), and a project's Vendors tab (a child of /projects/:code).
import type { RouteObject } from 'react-router';
import { People, PersonPage, peopleLoader, peopleRevalidate, personLoader } from './People.tsx';
import { VendorPage, Vendors, vendorLoader, vendorsLoader } from './Vendors.tsx';
import { ProjectVendors, projectVendorsLoader, projectVendorsRevalidate } from './ProjectVendors.tsx';

export const routes: RouteObject[] = [
  { path: 'people', loader: peopleLoader, shouldRevalidate: peopleRevalidate, Component: People },
  { path: 'people/:id', loader: personLoader, Component: PersonPage },
  { path: 'vendors', loader: vendorsLoader, Component: Vendors },
  { path: 'vendors/:id', loader: vendorLoader, Component: VendorPage },
];

/** Under /projects/:code. */
export const projectRoutes: RouteObject[] = [
  { path: 'vendors', loader: projectVendorsLoader, shouldRevalidate: projectVendorsRevalidate, Component: ProjectVendors },
];
