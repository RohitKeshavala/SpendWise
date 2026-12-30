import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

const app: Application = express();
const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:4200';

app.use(helmet());
app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
  }),
);
app.use(express.json());
app.use(cookieParser());

app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

interface JsonSyntaxError extends SyntaxError {
  status?: number;
  body?: unknown;
}

app.use((err: Error, _req: Request, res: Response, next: NextFunction) => {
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
  next(err);
});

export default app;
