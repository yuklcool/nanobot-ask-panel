import express from 'express';
import { toClientA2uiSurface } from '../services/a2ui-service.js';
import { toClientForm } from '../services/form-service.js';

export function createBootstrapRouter({ formService, a2uiService }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    res.json({
      pending: formService.listPending(req.query.chatId).map(toClientForm),
      surfaces: a2uiService.listVisible(req.query.chatId).map(toClientA2uiSurface),
    });
  });

  return router;
}
