import { hashPassword, passwordMatches } from './auth-password';

it('salts passwords independently and verifies only the correct credential', async () => {
  const password = 'a bench practice credential';
  const [a, b] = await Promise.all([hashPassword(password), hashPassword(password)]);
  expect(a).toMatch(/^scrypt\$32768\$8\$3\$/);
  expect(b).not.toBe(a);
  const attempts = await Promise.all([
    passwordMatches(password, a),
    passwordMatches('an incorrect credential', a),
    passwordMatches(password, undefined),
    passwordMatches(password, 'scrypt$32768$8$3$broken'),
  ]);
  expect(attempts).toEqual([true, false, false, false]);
});
