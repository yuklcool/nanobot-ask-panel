import express from 'express';
import { asyncRoute, browserSameOrigin, serviceAuth } from '../middleware.js';
import { toA2uiWaitResult, toClientA2uiSurface } from '../services/a2ui-service.js';
import { ServiceError } from '../services/service-error.js';

function parseWaitSeconds(value, maximum) {
  if (value == null || value === '') return maximum;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ServiceError(400, 'invalid_request', 'timeout must be a positive number');
  }
  return Math.min(parsed, maximum);
}

export function createA2uiRouter({ a2uiService, waitService, serviceToken, waitTimeoutSeconds }) {
  const router = express.Router();
  const requireService = serviceAuth(serviceToken);

  router.get('/surfaces', (req, res) => {
    res.json({ surfaces: a2uiService.listVisible(req.query.chatId).map(toClientA2uiSurface) });
  });

  router.post('/surfaces', requireService, (req, res) => {
    const surface = a2uiService.publish(req.body);
    res.status(201).json({
      id: surface.id,
      surfaceId: surface.surfaceId,
      protocolVersion: surface.protocolVersion,
      status: surface.status,
      createdAt: surface.createdAt,
      updatedAt: surface.updatedAt,
    });
  });

  router.get('/surfaces/:id', requireService, (req, res) => {
    res.json(a2uiService.get(req.params.id));
  });

  router.get('/surfaces/:id/wait', requireService, asyncRoute(async (req, res) => {
    const surface = a2uiService.get(req.params.id);
    if (a2uiService.store.isTerminal(surface)) return res.json(toA2uiWaitResult(surface));

    const seconds = parseWaitSeconds(req.query.timeout, waitTimeoutSeconds);
    const completed = await waitService.waitForSurface(surface.id, seconds * 1000);
    if (!completed) return res.status(204).end();
    return res.json(toA2uiWaitResult(completed));
  }));

  router.post('/surfaces/:id/actions', browserSameOrigin, (req, res) => {
    const surface = a2uiService.action(req.params.id, req.body);
    res.json({ ok: true, id: surface.id, surfaceId: surface.surfaceId, status: surface.status });
  });

  router.post('/surfaces/:id/cancel', requireService, (req, res) => {
    const surface = a2uiService.cancel(req.params.id);
    res.json({ ok: true, id: surface.id, surfaceId: surface.surfaceId, status: surface.status });
  });

  return router;
}
