/**
 * The retired Monday webhook receiver answers 410 Gone to every request and never
 * reaches the database. Mounted the same way as in server.js, ahead of the
 * API-key webhook routes.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const db = require('../../db/connection');
const mondayWebhookRoutes = require('../../routes/webhooks/monday');

describe('/api/webhooks/monday (retired)', () => {
  let server;
  let baseUrl;
  let querySpy;
  let catchAll;

  beforeAll(async () => {
    querySpy = vi.spyOn(db, 'query').mockRejectedValue(new Error('db must not be used'));
    catchAll = vi.fn((req, res) => res.status(200).json({ reached: true }));

    const app = express();
    app.use(express.json());
    app.use('/api/webhooks/monday', mondayWebhookRoutes);
    app.use('/api/webhooks', catchAll);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    querySpy.mockRestore();
    await new Promise((resolve) => server.close(resolve));
  });

  const cases = [
    ['POST', '/api/webhooks/monday', { event: { type: 'delete_item', boardId: 1, pulseId: 2 } }],
    ['POST', '/api/webhooks/monday', { challenge: 'abc' }],
    ['POST', '/api/webhooks/monday?token=anything', { event: { type: 'create_item' } }],
    ['GET', '/api/webhooks/monday', undefined],
    ['PUT', '/api/webhooks/monday/extra/path', { event: {} }],
  ];

  it.each(cases)('%s %s returns 410', async (method, path, body) => {
    const res = await fetch(baseUrl + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });

    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: 'The Monday webhook receiver is retired.' });
  });

  it('never touches the database or falls through to the API-key routes', () => {
    expect(querySpy).not.toHaveBeenCalled();
    expect(catchAll).not.toHaveBeenCalled();
  });
});
