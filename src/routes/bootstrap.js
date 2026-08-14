import express from 'express';
import { toClientForm } from '../services/form-service.js';

export function createBootstrapRouter({ formService }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    res.json({ pending: formService.listPending(req.query.chatId).map(toClientForm) });
  });

  return router;
}