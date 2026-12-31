import { Router } from 'express';
import { authController } from './auth.controller.js';
import { validate } from '../../middleware/validate.js';
import { registerSchema, loginSchema } from './auth.schema.js';
import { requireAuth } from '../../middleware/auth.js';
import { authRateLimiter } from '../../middleware/rateLimit.js';

const router = Router();

router.post(
  '/register',
  authRateLimiter,
  validate({ body: registerSchema }),
  (req, res, next) => authController.register(req, res, next),
);

router.post(
  '/login',
  authRateLimiter,
  validate({ body: loginSchema }),
  (req, res, next) => authController.login(req, res, next),
);

router.post('/refresh', (req, res, next) => authController.refresh(req, res, next));

router.post('/logout', (req, res, next) => authController.logout(req, res, next));

router.post('/logout-all', requireAuth, (req, res, next) => authController.logoutAll(req, res, next));

router.get('/me', requireAuth, (req, res, next) => authController.me(req, res, next));

export default router;
