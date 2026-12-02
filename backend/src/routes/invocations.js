import express from 'express';
import { requireAuth } from '../middleware.js';
import { getInvocationForUser } from '../services/sessionFlow.js';

const router = express.Router();

router.get('/:invocationId', requireAuth, (req, res) => {
  res.json(getInvocationForUser(req.user, req.params.invocationId));
});

export default router;
