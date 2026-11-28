const sessionExpiredMessage = 'Your session has expired. Please log in again.';
const adminRevokedMessage = 'Your administrator access has been revoked.';
const adminRequiredError = 'Admin access is required.';

let signedIn = () => false;
let onExpired = () => {};
let onAdminRevoked = () => {};
let installed = false;

function requestUrl(config) {
  return config && config.url ? config.url : '';
}

function requestMethod(config) {
  return ((config && config.method) || 'get').toLowerCase();
}

// Login, registration, and logout failures are not expired sessions.
// A public report list is not an authenticated request either.
function isAuthenticatedRequest(config) {
  const url = requestUrl(config);
  const method = requestMethod(config);
  if (url.includes('/api/auth/login') || url.includes('/api/auth/register') || url.includes('/api/auth/logout') || url.includes('/api/auth/google')) {
    return false;
  }
  if (url.includes('/api/auth/me')) {
    return true;
  }
  if (url.includes('/api/reports/mine') || url.includes('/api/reports/queue')) {
    return true;
  }
  if (method === 'post' && /\/api\/reports\/?$/.test(url)) {
    return true;
  }
  if (method === 'put' && url.includes('/api/reports/') && url.includes('/status')) {
    return true;
  }
  return false;
}

function configureSessionExpiry({ isSignedIn, onExpiredSession, onAdminAccessRevoked }) {
  signedIn = isSignedIn;
  onExpired = onExpiredSession;
  onAdminRevoked = onAdminAccessRevoked;
}

function installSessionExpiryInterceptor(axios) {
  if (installed) {
    return;
  }
  installed = true;
  axios.interceptors.response.use(
    (response) => response,
    (error) => {
      const status = error.response && error.response.status;
      const serverError = error.response && error.response.data && error.response.data.error;
      if (status === 401 && signedIn() && isAuthenticatedRequest(error.config)) {
        onExpired();
      } else if (status === 403 && signedIn() && serverError === adminRequiredError) {
        onAdminRevoked();
      }
      return Promise.reject(error);
    }
  );
}

export {
  sessionExpiredMessage,
  adminRevokedMessage,
  configureSessionExpiry,
  installSessionExpiryInterceptor,
  isAuthenticatedRequest,
};
