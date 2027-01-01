import { Router } from 'express';
import { authController } from './auth.controller.js';
import { validate } from '../../middleware/validate.js';
import {
  registerSchema,
  loginSchema,
  updateProfileSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from './auth.schema.js';
import { requireAuth } from '../../middleware/auth.js';
import { authRateLimiter, createRateLimiter } from '../../middleware/rateLimit.js';

const refreshRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many token refresh attempts, please try again later',
});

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

router.post('/refresh', refreshRateLimiter, (req, res, next) =>
  authController.refresh(req, res, next),
);

router.post('/logout', (req, res, next) => authController.logout(req, res, next));

router.post('/logout-all', requireAuth, (req, res, next) => authController.logoutAll(req, res, next));

router.get('/me', requireAuth, (req, res, next) => authController.me(req, res, next));

router.patch(
  '/me',
  requireAuth,
  validate({ body: updateProfileSchema }),
  (req, res, next) => authController.updateMe(req, res, next),
);

router.post(
  '/change-password',
  requireAuth,
  authRateLimiter,
  validate({ body: changePasswordSchema }),
  (req, res, next) => authController.changePassword(req, res, next),
);

router.post(
  '/forgot-password',
  authRateLimiter,
  validate({ body: forgotPasswordSchema }),
  (req, res, next) => authController.forgotPassword(req, res, next),
);

router.post(
  '/reset-password',
  authRateLimiter,
  validate({ body: resetPasswordSchema }),
  (req, res, next) => authController.resetPassword(req, res, next),
);

export default router;
