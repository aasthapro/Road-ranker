const writeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const rejectedOrigin = { error: 'This request origin is not allowed.' };

// State-changing requests must send the configured frontend origin.
// A missing Origin is rejected as well. GET, HEAD, and OPTIONS pass through.
function requireAllowedOrigin(clientOrigin) {
  return function checkRequestOrigin(req, res, next) {
    const method = typeof req.method === 'string' ? req.method.toUpperCase() : '';
    if (!writeMethods.has(method)) {
      return next();
    }

    const origin = req.headers ? req.headers.origin : undefined;
    if (origin === clientOrigin) {
      return next();
    }

    return res.status(403).json(rejectedOrigin);
  };
}

module.exports = {
  requireAllowedOrigin,
  rejectedOrigin,
};
