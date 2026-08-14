import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { asyncRoute, browserSameOrigin, serviceAuth } from '../middleware.js';

function safeOriginalName(value) {
  return path.basename(value || 'upload').replace(/[\u0000-\u001f\u007f]/g, '_').slice(0, 255);
}

function uploadedFiles(files = []) {
  return files.map((file) => ({
    originalName: safeOriginalName(file.originalname),
    mimeType: file.mimetype || 'application/octet-stream',
    size: file.size,
    diskPath: path.resolve(file.path),
  }));
}

async function removeUploads(files = []) {
  await Promise.all(files.map((file) => fs.rm(file.path, { force: true }).catch(() => {})));
}

export function createQueueRouter({ queueService, upload, serviceToken }) {
  const router = express.Router();

  router.post('/', browserSameOrigin, upload.array('files', 20), asyncRoute(async (req, res) => {
    try {
      const items = queueService.enqueue(
        req.body?.chatId,
        req.body?.notes,
        uploadedFiles(req.files),
      );
      return res.status(201).json({
        ok: true,
        queued: items.map((item) => ({ id: item.id, type: item.type })),
      });
    } catch (error) {
      await removeUploads(req.files);
      throw error;
    }
  }));

  router.post('/consume', serviceAuth(serviceToken), (req, res) => {
    res.json({ items: queueService.consume(req.body?.chatId) });
  });

  return router;
}