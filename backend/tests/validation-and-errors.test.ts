import express, { Request, Response } from 'express';
import request from 'supertest';
import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import app from '../src/app.js';
import { AppError } from '../src/errors/AppError.js';
import { createErrorHandler, notFoundHandler } from '../src/middleware/errorHandler.js';
import { validate } from '../src/middleware/validate.js';

function createTestApp(options: { isProduction?: boolean } = {}) {
  const testApp = express();
  testApp.use(express.json());

  const handlerSpy = vi.fn((req: Request, res: Response) => {
    res.status(200).json({
      params: req.params,
      query: req.query,
      body: req.body,
    });
  });

  testApp.post(
    '/items/:id',
    validate({
      params: z.object({ id: z.string().uuid() }),
      query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(10) }),
      body: z.object({
        name: z.string().min(2),
        amountCents: z.number().int().positive(),
      }),
    }),
    handlerSpy,
  );

  testApp.get('/app-error', () => {
    throw new AppError(409, 'DUPLICATE_ENTRY', 'Resource already exists', { field: 'email' });
  });

  testApp.get('/app-error-no-details', () => {
    throw new AppError(403, 'FORBIDDEN', 'Access denied');
  });

  testApp.get('/unexpected-error', () => {
    throw new Error('Sensitive DB connection string leak');
  });

  testApp.post(
    '/async-refine-error',
    validate({
      body: z.object({ name: z.string() }).superRefine(async () => {
        throw new Error('Async refinement failure');
      }),
    }),
    handlerSpy,
  );

  testApp.use(notFoundHandler);
  testApp.use(createErrorHandler(options));

  return { testApp, handlerSpy };
}

describe('validate middleware', () => {
  it('passes valid params, query, and body to the route handler with parsed values', async () => {
    const { testApp, handlerSpy } = createTestApp();
    const validUuid = '550e8400-e29b-41d4-a716-446655440000';

    const res = await request(testApp)
      .post(`/items/${validUuid}?limit=25`)
      .send({ name: 'Coffee', amountCents: 450 });

    expect(res.status).toBe(200);
    expect(handlerSpy).toHaveBeenCalledTimes(1);
    expect(res.body).toEqual({
      params: { id: validUuid },
      query: { limit: 25 },
      body: { name: 'Coffee', amountCents: 450 },
    });
  });

  it('returns 400 with field-level details for invalid body before reaching business logic', async () => {
    const { testApp, handlerSpy } = createTestApp();
    const validUuid = '550e8400-e29b-41d4-a716-446655440000';

    const res = await request(testApp)
      .post(`/items/${validUuid}`)
      .send({ name: 'A', amountCents: -10 });

    expect(res.status).toBe(400);
    expect(handlerSpy).not.toHaveBeenCalled();
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toBe('Validation failed');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ location: 'body', field: 'name' }),
        expect.objectContaining({ location: 'body', field: 'amountCents' }),
      ]),
    );
  });

  it('returns 400 with field-level details for invalid query and params before reaching business logic', async () => {
    const { testApp, handlerSpy } = createTestApp();

    const res = await request(testApp)
      .post('/items/not-a-uuid?limit=0')
      .send({ name: 'Coffee', amountCents: 450 });

    expect(res.status).toBe(400);
    expect(handlerSpy).not.toHaveBeenCalled();
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ location: 'params', field: 'id' }),
        expect.objectContaining({ location: 'query', field: 'limit' }),
      ]),
    );
  });

  it('forwards unexpected non-ZodError rejections from async schema refinements to errorHandler', async () => {
    const { testApp, handlerSpy } = createTestApp({ isProduction: false });

    const res = await request(testApp)
      .post('/async-refine-error')
      .send({ name: 'Coffee' });

    expect(res.status).toBe(500);
    expect(handlerSpy).not.toHaveBeenCalled();
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res.body.error.message).toBe('Async refinement failure');
  });
});

describe('errorHandler and notFoundHandler', () => {
  it('returns 404 JSON error for unknown routes on main app', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route GET /api/does-not-exist not found',
      },
    });
  });

  it('formats AppError with status code, code, message, and optional details', async () => {
    const { testApp } = createTestApp();

    const resWithDetails = await request(testApp).get('/app-error');
    expect(resWithDetails.status).toBe(409);
    expect(resWithDetails.body).toEqual({
      error: {
        code: 'DUPLICATE_ENTRY',
        message: 'Resource already exists',
        details: { field: 'email' },
      },
    });

    const resNoDetails = await request(testApp).get('/app-error-no-details');
    expect(resNoDetails.status).toBe(403);
    expect(resNoDetails.body).toEqual({
      error: {
        code: 'FORBIDDEN',
        message: 'Access denied',
      },
    });
    expect('details' in resNoDetails.body.error).toBe(false);
  });

  it('returns 500 without leaking internal message or stack trace in production', async () => {
    const { testApp } = createTestApp({ isProduction: true });

    const res = await request(testApp).get('/unexpected-error');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('Sensitive DB connection string leak');
    expect(res.body.error.details).toBeUndefined();
  });

  it('includes error details and stack in non-production for debugging', async () => {
    const { testApp } = createTestApp({ isProduction: false });

    const res = await request(testApp).get('/unexpected-error');

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res.body.error.message).toBe('Sensitive DB connection string leak');
    expect(res.body.error.details?.stack).toBeDefined();
  });

  it('delegates to next(err) without writing a response when res.headersSent is true', () => {
    const handler = createErrorHandler({ isProduction: true });
    const err = new Error('Late stream error');
    const res = {
      headersSent: true,
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as unknown as Response;
    const next = vi.fn();

    handler(err, {} as Request, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(err);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });
});
