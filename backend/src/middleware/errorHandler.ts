import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors/AppError.js';

interface JsonSyntaxError extends SyntaxError {
  status?: number;
  body?: unknown;
}

export interface ErrorHandlerOptions {
  isProduction?: boolean;
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
    },
  });
}

export function createErrorHandler(options: ErrorHandlerOptions = {}) {
  return (err: Error, _req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';

    const syntaxErr = err as JsonSyntaxError;
    if (syntaxErr instanceof SyntaxError && syntaxErr.status === 400 && 'body' in syntaxErr) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON request body',
        },
      });
      return;
    }

    if (err instanceof AppError) {
      const body: {
        error: {
          code: string;
          message: string;
          details?: unknown;
        };
      } = {
        error: {
          code: err.code,
          message: err.message,
        },
      };

      if (err.details !== undefined) {
        body.error.details = err.details;
      }

      res.status(err.statusCode).json(body);
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: err.issues.map((issue) => ({
            field: issue.path.join('.') || 'root',
            message: issue.message,
            code: issue.code,
          })),
        },
      });
      return;
    }

    if (process.env.NODE_ENV !== 'test') {
      console.error('Unhandled error:', err.message);
    }

    if (isProduction) {
      res.status(500).json({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected error occurred',
        },
      });
      return;
    }

    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: err.message || 'An unexpected error occurred',
        ...(err.stack ? { details: { stack: err.stack } } : {}),
      },
    });
  };
}

export const errorHandler = createErrorHandler();
