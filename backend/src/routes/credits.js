import express from 'express';
import { requireAuth } from '../middleware.js';
import { getBalance, ledgerForUser } from '../services/credits.js';

const router = express.Router();
router.use(requireAuth);

router.get('/balance', (req, res) => {
  res.json(getBalance(req.user.user_id));
});

router.get('/ledger', (req, res) => {
  res.json({ entries: ledgerForUser(req.user.user_id, Math.min(Number(req.query.limit) || 50, 200)) });
});

router.post('/topup', (req, res) => {
  const { client_request_id, amount } = req.body || {};
  if (!client_request_id || !Number.isInteger(Number(amount))) {
    res.status(400).json({ code: 'INVALID_REQUEST', message: '缺少 client_request_id 或 amount' });
    return;
  }
  res.status(501).json({
    code: 'TOPUP_NOT_IMPLEMENTED',
    message: '充值能力未开放，请联系管理员调整积分。',
  });
});

export default router;
