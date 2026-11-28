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

test('the admin queue is an authenticated request', () => {
  expect(isAuthenticatedRequest({
    url: 'http://localhost:5000/api/reports/queue',
    method: 'get',
  })).toBe(true);
});

test('the public report list is not an authenticated request', () => {
  expect(isAuthenticatedRequest({
    url: 'http://localhost:5000/api/reports',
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
