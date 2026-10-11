import { createBrowserRouter, createMemoryRouter, type RouteObject } from 'react-router';
import { Layout } from '../components/Layout';
import { Group } from './Group';
import { Home } from './Home';
import { Help } from './Help';
import { Join } from './Join';
import { LinkPhone } from './LinkPhone';
import { NotFound } from './pages';
import { RecoverPhone } from './RecoverPhone';
import { SignIn } from './SignIn';

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/groups/:groupId', element: <Group /> },
      { path: '/sign-in', element: <SignIn /> },
      { path: '/link', element: <LinkPhone /> },
      { path: '/recover', element: <RecoverPhone /> },
      { path: '/help', element: <Help /> },
      { path: '/join/:token', element: <Join /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
export const createTestRouter = (path: string) => createMemoryRouter(routes, { initialEntries: [path] });
