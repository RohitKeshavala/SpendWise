import { NextFunction, Request, Response } from 'express';
import { ZodError, ZodTypeAny } from 'zod';
import { AppError } from '../errors/AppError.js';

export interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export interface ValidationFieldError {
  location: 'body' | 'query' | 'params';
  field: string;
  message: string;
  code: string;
}

function formatZodIssues(
  location: 'body' | 'query' | 'params',
  error: ZodError,
): ValidationFieldError[] {
  return error.issues.map((issue) => ({
    location,
    field: issue.path.length > 0 ? issue.path.join('.') : location,
    message: issue.message,
    code: issue.code,
  }));
}

export function validate(schemas: ValidationSchemas) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const errors: ValidationFieldError[] = [];

      if (schemas.params) {
        const result = await schemas.params.safeParseAsync(req.params);
        if (!result.success) {
          errors.push(...formatZodIssues('params', result.error));
        } else {
          req.params = result.data;
        }
      }

      if (schemas.query) {
        const result = await schemas.query.safeParseAsync(req.query);
        if (!result.success) {
          errors.push(...formatZodIssues('query', result.error));
        } else {
          req.query = result.data;
        }
      }

      if (schemas.body) {
        const result = await schemas.body.safeParseAsync(req.body);
        if (!result.success) {
          errors.push(...formatZodIssues('body', result.error));
        } else {
          req.body = result.data;
        }
      }

      if (errors.length > 0) {
        next(new AppError(400, 'VALIDATION_ERROR', 'Validation failed', errors));
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
