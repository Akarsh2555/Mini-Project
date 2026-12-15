import { createRateLimiter } from './auth-rate-limit';
import { ApiError } from './errors';

it('limits keys independently and resumes after the advertised window', () => {
  let now = 1000;
  const limit = createRateLimiter(() => now);
  const reply = { header: vi.fn() };
  for (let attempt = 0; attempt < 10; attempt++) limit('address-a', 10, reply);

  expect(() => limit('address-a', 10, reply)).toThrow(ApiError);
  expect(reply.header).toHaveBeenLastCalledWith('Retry-After', '60');
  expect(() => limit('address-b', 10, reply)).not.toThrow();

  now += 59_900;
  expect(() => limit('address-a', 10, reply)).toThrow(ApiError);
  expect(reply.header).toHaveBeenLastCalledWith('Retry-After', '1');
  now += 100;
  expect(() => limit('address-a', 10, reply)).not.toThrow();
});
