import { timingSafeEqual } from 'node:crypto';

function tokenMatches(header, expected) {
  if (!expected) return true;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;

  const actual = Buffer.from(header.slice(7));
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

export function serviceAuth(serviceToken) {
  return (req, res, next) => {
    if (tokenMatches(req.get('authorization'), serviceToken)) return next();
    return res.status(401).json({ error: { code: 'unauthorized', message: 'unauthorized' } });
  };
}

export function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function firstForwardedValue(value) {
  return typeof value === 'string' ? value.split(',', 1)[0].trim() : '';
}

export function browserSameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin) return next();

  const protocol = firstForwardedValue(req.get('x-forwarded-proto')) || req.protocol;
  const host = firstForwardedValue(req.get('x-forwarded-host')) || req.get('host');
  try {
    if (new URL(origin).origin === `${protocol}://${host}`) return next();
  } catch {
    // Invalid Origin values are rejected below.
  }
  return res.status(403).json({
    error: { code: 'origin_not_allowed', message: 'cross-origin browser request rejected' },
  });
}