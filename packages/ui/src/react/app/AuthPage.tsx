import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { signIn, userKey } from './api';
import { safeReturnTo } from './navigation';
import { messageFor } from './Shell';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const registration = mode === 'register';
  const [params] = useSearchParams();
  const returnTo = safeReturnTo(params.get('returnTo'));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fieldId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mutation = useMutation({
    mutationFn: (credentials: { email: string; password: string; name?: string }) => signIn(mode, credentials),
    onSuccess: async (user) => {
      await queryClient.cancelQueries();
      queryClient.clear();
      queryClient.setQueryData(userKey, user);
      navigate(returnTo, { replace: true });
    },
  });

  useEffect(() => { headingRef.current?.focus(); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const email = String(values.get('email') ?? '').trim();
    const password = String(values.get('password') ?? '');
    const name = String(values.get('name') ?? '').trim();
    mutation.mutate({ email, password, ...(registration && name ? { name } : {}) });
  }

  const switchPath = (registration ? '/login' : '/register') +
    (returnTo === '/' ? '' : `?${new URLSearchParams({ returnTo })}`);

  return <main className="app-auth-page">
    <section className="app-form-card">
      <p className="app-form-brand">Microwave virtual lab</p>
      <h1 tabIndex={-1} ref={headingRef}>{registration ? 'Create your account' : 'Sign in'}</h1>
      <form onSubmit={submit} className="app-form">
        {registration && <label htmlFor={`${fieldId}-name`}><span>Name <small>(optional)</small></span>
          <input id={`${fieldId}-name`} name="name" maxLength={100} autoComplete="name" />
        </label>}
        <label htmlFor={`${fieldId}-email`}>Email
          <input id={`${fieldId}-email`} name="email" type="email" required maxLength={254} autoComplete="email" />
        </label>
        <label htmlFor={`${fieldId}-password`}>Password
          <input id={`${fieldId}-password`} name="password" type="password" required
            autoComplete={registration ? 'new-password' : 'current-password'}
            minLength={registration ? 12 : 1} maxLength={256}
            aria-describedby={registration ? `${fieldId}-password-help` : undefined} />
        </label>
        {registration && <p className="app-form-help" id={`${fieldId}-password-help`}>Use at least 12 characters.</p>}
        {mutation.isError && <p role="alert" className="app-form-error">{messageFor(mutation.error)}</p>}
        <button type="submit" className="app-button app-button-primary" disabled={mutation.isPending}>
          {mutation.isPending ? (registration ? 'Creating account…' : 'Signing in…') : (registration ? 'Create account' : 'Sign in')}
        </button>
      </form>
      <p className="app-account-switch">{registration ? 'Already registered?' : 'New to the lab?'}{' '}
        <Link to={switchPath}>{registration ? 'Sign in' : 'Create an account'}</Link>
      </p>
    </section>
  </main>;
}
