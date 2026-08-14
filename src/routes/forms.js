import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { asyncRoute, browserSameOrigin, serviceAuth } from '../middleware.js';
import { toClientForm, toWaitResult } from '../services/form-service.js';
import { ServiceError } from '../services/service-error.js';

function parseAnswers(value) {
  if (typeof value !== 'string') return value ?? {};
  try {
    return JSON.parse(value);
  } catch {
    throw new ServiceError(400, 'invalid_answers', 'answers must contain valid JSON');
  }
}

function safeOriginalName(value) {
  return path.basename(value || 'upload').replace(/[\u0000-\u001f\u007f]/g, '_').slice(0, 255);
}

function uploadedFiles(files = []) {
  return files.map((file) => ({
    id: `file_${randomUUID()}`,
    fieldId: file.fieldname,
    originalName: safeOriginalName(file.originalname),
    mimeType: file.mimetype || 'application/octet-stream',
    size: file.size,
    diskPath: path.resolve(file.path),
  }));
}

async function removeUploads(files = []) {
  await Promise.all(files.map((file) => fs.rm(file.path, { force: true }).catch(() => {})));
}

function parseWaitSeconds(value, maximum) {
  if (value == null || value === '') return maximum;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ServiceError(400, 'invalid_request', 'timeout must be a positive number');
  }
  return Math.min(parsed, maximum);
}

export function createFormsRouter({ formService, waitService, upload, serviceToken, waitTimeoutSeconds }) {
  const router = express.Router();
  const requireService = serviceAuth(serviceToken);

  router.get('/', (req, res) => {
    const pending = formService.listPending(req.query.chatId);
    res.json({ forms: pending.map(toClientForm) });
  });

  router.post('/', requireService, (req, res) => {
    const form = formService.create(req.body);
    res.status(201).json({
      id: form.id,
      status: form.status,
      createdAt: form.createdAt,
      expiresAt: form.expiresAt,
    });
  });

  router.get('/:id', requireService, (req, res) => {
    res.json(formService.get(req.params.id));
  });

  router.get('/:id/wait', requireService, asyncRoute(async (req, res) => {
    const form = formService.get(req.params.id);
    if (formService.formStore.isTerminal(form)) {
      return res.json(toWaitResult(form));
    }

    const seconds = parseWaitSeconds(req.query.timeout, waitTimeoutSeconds);
    const completed = await waitService.waitForForm(form.id, seconds * 1000);
    if (!completed) return res.status(204).end();
    return res.json(toWaitResult(completed));
  }));

  router.post('/:id/answer', browserSameOrigin, upload.any(), asyncRoute(async (req, res) => {
    try {
      const form = formService.answer(
        req.params.id,
        parseAnswers(req.body?.answers),
        uploadedFiles(req.files),
      );
      return res.json({ ok: true, id: form.id, status: form.status });
    } catch (error) {
      await removeUploads(req.files);
      throw error;
    }
  }));

  router.post('/:id/cancel', browserSameOrigin, (req, res) => {
    const form = formService.cancel(req.params.id, req.body?.reason);
    res.json({ ok: true, id: form.id, status: form.status });
  });

  return router;
}