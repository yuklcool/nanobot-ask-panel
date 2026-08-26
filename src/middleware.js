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

export function browserSameOrigin(req, res, next) {
  next();
}