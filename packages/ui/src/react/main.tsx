import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import '../styles.css';
import { createLabRouter } from './app/router';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: false } },
});
const router = createLabRouter(queryClient);
const mount = document.getElementById('app');
if (mount) {
  createRoot(mount).render(<StrictMode><QueryClientProvider client={queryClient}>
    <RouterProvider router={router} fallbackElement={<p role="status" className="page">Loading virtual lab…</p>} />
  </QueryClientProvider></StrictMode>);
}
