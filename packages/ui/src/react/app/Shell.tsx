import type { PublicUser } from '@lab/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, isRouteErrorResponse, useLocation, useNavigate, useNavigation, useRouteError, useRouteLoaderData } from 'react-router-dom';
import { signOut, userKey } from './api';

export function AppShell() {
  const user = useRouteLoaderData('protected') as PublicUser;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const { pathname } = useLocation();
  const main = useRef<HTMLDivElement>(null);
  const logout = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      await queryClient.cancelQueries();
      queryClient.clear();
      navigate('/login', { replace: true });
    },
  });

  useEffect(() => {
    main.current?.querySelector<HTMLElement>('h1[tabindex="-1"]')?.focus({ preventScroll: true });
  }, [pathname]);

  return <>
    <a className="app-skip-link" href="#main-content">Skip to main content</a>
    <header className="app-header">
      <nav aria-label="Main navigation" className="app-nav">
        <Link className="app-brand" to="/">Microwave virtual lab</Link>
        <div className="app-nav-pages">
          <NavLink to="/experiments">Experiments</NavLink>
          <NavLink to="/runs">Run history</NavLink>
          {user.role === 'instructor' && <NavLink to="/instructor">Instructor dashboard</NavLink>}
        </div>
        <div className="app-account">
          <span>{user.name}</span>
          <button type="button" onClick={() => logout.mutate()} disabled={logout.isPending}>
            {logout.isPending ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </nav>
      {logout.isError && <p role="alert" className="app-account-error">{messageFor(logout.error)}</p>}
      <span className="app-sr-status" role="status">{navigation.state === 'loading' ? 'Opening page…' : ''}</span>
    </header>
    <div id="main-content" tabIndex={-1} ref={main}><Outlet /></div>
  </>;
}

export function messageFor(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Please try again.';
}

export function NotFound() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <main className="app-page app-status-page">
    <h1 tabIndex={-1} ref={heading}>Page not found</h1>
    <p>The page may have moved, or the address may be incorrect.</p>
    <Link className="app-button app-button-primary" to="/experiments">All experiments</Link>
  </main>;
}

export function RouteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />;
  if (isRouteErrorResponse(error) && error.status === 403) return <main className="app-page app-status-page">
    <h1 tabIndex={-1}>Access denied</h1>
    <p role="alert">{error.statusText || 'This account does not have access to this page.'}</p>
    <Link className="app-button" to="/experiments">All experiments</Link>
  </main>;
  return <main className="app-page app-status-page">
    <h1 tabIndex={-1}>Could not open this page</h1>
    <p role="alert">{isRouteErrorResponse(error) ? error.statusText || 'Please try again.' : messageFor(error)}</p>
    <Link className="app-button" to="/experiments">All experiments</Link>
  </main>;
}
