import { createBrowserRouter, createMemoryRouter, type RouteObject } from 'react-router';
import { Layout } from '../components/Layout';
import { Home } from './Home';
import { Join } from './Join';
import { NotFound } from './pages';
import { SignIn } from './SignIn';

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/sign-in', element: <SignIn /> },
      { path: '/join/:token', element: <Join /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
export const createTestRouter = (path: string) => createMemoryRouter(routes, { initialEntries: [path] });
