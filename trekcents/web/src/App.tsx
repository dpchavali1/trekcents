import { RouterProvider } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
import { createAppRouter } from './routes/router';

const router = createAppRouter();
export const App = () => <ErrorBoundary><RouterProvider router={router} /></ErrorBoundary>;
