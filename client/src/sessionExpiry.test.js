import { isAuthenticatedRequest } from './sessionExpiry';

test('google authentication is not treated as an expired session', () => {
  expect(isAuthenticatedRequest({
    url: 'http://localhost:5000/api/auth/google',
    method: 'post',
  })).toBe(false);
  expect(isAuthenticatedRequest({
    url: 'http://localhost:5000/api/auth/google/client-id',
    method: 'get',
  })).toBe(false);
});

test('password login and registration are not treated as an expired session', () => {
  expect(isAuthenticatedRequest({
    url: 'http://localhost:5000/api/auth/login',
    method: 'post',
  })).toBe(false);
  expect(isAuthenticatedRequest({
    url: 'http://localhost:5000/api/auth/register',
    method: 'post',
  })).toBe(false);
});
