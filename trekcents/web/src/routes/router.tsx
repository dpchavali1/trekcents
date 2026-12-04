import { lazy, Suspense, type ComponentType, type ReactElement } from 'react';
import { t } from '../i18n';
import { createBrowserRouter, createMemoryRouter, type RouteObject } from 'react-router';
import { Layout } from '../components/Layout';
import { RouteError } from '../components/ErrorBoundary';
import { loadPage } from './chunkReload';
import { Home } from './Home';
import { NotFound } from './pages';

// Less-common routes are split into their own chunks; Home and NotFound stay in the entry chunk.
const named = <K extends string>(load: () => Promise<Record<K, ComponentType>>, key: K) =>
  lazy(async () => ({ default: (await loadPage(load))[key] }));

const Account = named(() => import('./Account'), 'Account');
const Group = named(() => import('./Group'), 'Group');
const Help = named(() => import('./Help'), 'Help');
const Join = named(() => import('./Join'), 'Join');
const LinkPhone = named(() => import('./LinkPhone'), 'LinkPhone');
const RecoverPhone = named(() => import('./RecoverPhone'), 'RecoverPhone');
const SignIn = named(() => import('./SignIn'), 'SignIn');
const Spending = named(() => import('./Spending'), 'Spending');
const Verify = named(() => import('./Verify'), 'Verify');

const Fallback = () => <p role="status" aria-live="polite">{t('Loading…')}</p>;
const split = (page: ReactElement) => <Suspense fallback={<Fallback />}>{page}</Suspense>;

export const routes: RouteObject[] = [
  // The app's human check page: no site chrome, works signed out (docs/TURNSTILE_PLAN.md).
  { path: '/verify', element: split(<Verify />), errorElement: <RouteError /> },
  {
    element: <Layout />,
    // The router catches render errors itself, so the app-level ErrorBoundary never sees them; without this it shows
    // React Router's developer screen.
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/account', element: split(<Account />) },
      { path: '/groups/:groupId', element: split(<Group />) },
      { path: '/spending', element: split(<Spending />) },
      { path: '/sign-in', element: split(<SignIn />) },
      { path: '/link', element: split(<LinkPhone />) },
      { path: '/recover', element: split(<RecoverPhone />) },
      { path: '/help', element: split(<Help />) },
      { path: '/join/:token', element: split(<Join />) },
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
export const createTestRouter = (path: string) => createMemoryRouter(routes, { initialEntries: [path] });
