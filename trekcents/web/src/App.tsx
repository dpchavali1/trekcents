import { RouterProvider } from 'react-router';
import { SessionProvider } from './auth/session';
import { ErrorBoundary } from './components/ErrorBoundary';
import { createAppRouter } from './routes/router';

const router = createAppRouter();
export const App = () => <ErrorBoundary><SessionProvider><RouterProvider router={router} /></SessionProvider></ErrorBoundary>;
