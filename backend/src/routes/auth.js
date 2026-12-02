import express from 'express';
import { createCaptcha, register, login, logout, changePassword, getCredits, userPublic } from '../services/auth.js';
import { requireAuth } from '../middleware.js';

const router = express.Router();

router.post('/captcha', (req, res) => {
  res.json(createCaptcha(req.ip));
});

router.post('/register', (req, res) => {
  const result = register(
    {
      username: req.body?.username,
      password: req.body?.password,
      captchaId: req.body?.captcha_id,
      captchaAnswer: req.body?.captcha_answer,
      agreement: req.body?.agreement,
    },
    req.ip,
  );
  res.status(201).json(result);
});

router.post('/login', (req, res) => {
  const result = login(
    {
      username: req.body?.username,
      password: req.body?.password,
      captchaId: req.body?.captcha_id,
      captchaAnswer: req.body?.captcha_answer,
    },
    req.ip,
  );
  res.json(result);
});

router.post('/logout', requireAuth, (req, res) => {
  if (req.tokenHash) logout(req.tokenHash);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: userPublic(req.user), credits: getCredits(req.user.user_id) });
});

router.post('/password', requireAuth, (req, res) => {
  changePassword(req.user, {
    oldPassword: req.body?.old_password,
    newPassword: req.body?.new_password,
  });
  res.json({ ok: true, message: '密码已修改，请重新登录' });
});

export default router;
