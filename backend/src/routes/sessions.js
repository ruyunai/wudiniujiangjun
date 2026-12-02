import express from 'express';
import { requireAuth } from '../middleware.js';
import {
  createSession,
  startStageRun,
  confirmStage,
  rollbackSession,
  sessionDetail,
  listMySessions,
  getInvocationForUser,
  s6ScriptPreview,
} from '../services/sessionFlow.js';
import { listSnapshots, getOwnedSession } from '../services/sessionData.js';

const router = express.Router();
router.use(requireAuth);

router.post('/', async (req, res) => {
  const result = await createSession(req.user.user_id, String(req.body?.source_asset_id || ''));
  res.status(201).json(result);
});

router.get('/', (req, res) => {
  res.json({ sessions: listMySessions(req.user, req.query.limit) });
});

router.get('/:sessionId', (req, res) => {
  res.json(sessionDetail(req.user, req.params.sessionId));
});

router.get('/:sessionId/snapshots', (req, res) => {
  getOwnedSession(req.user.user_id, req.params.sessionId);
  let snapshots = listSnapshots(req.params.sessionId);
  if (req.query.confirmed === 'true') {
    snapshots = snapshots.filter((snapshot) => snapshot.confirmed);
  }
  if (req.query.stage) {
    snapshots = snapshots.filter((snapshot) => snapshot.stage === req.query.stage);
  }
  res.json({ snapshots });
});

router.get('/:sessionId/stages/S6/script', (req, res) => {
  res.json(s6ScriptPreview(req.user, req.params.sessionId, { styleId: req.query.style_id }));
});

router.post('/:sessionId/stages/:stage/run', (req, res) => {
  const result = startStageRun(req.user, req.params.sessionId, req.params.stage, req.body || {});
  res.json(result);
});

router.post('/:sessionId/stages/:stage/confirm', (req, res) => {
  const result = confirmStage(req.user, req.params.sessionId, req.params.stage, req.body || {});
  res.json(result);
});

router.post('/:sessionId/rollback', (req, res) => {
  const result = rollbackSession(req.user, req.params.sessionId, {
    targetStage: req.body?.target_stage,
    reason: req.body?.reason,
  });
  res.json(result);
});

router.get('/:sessionId/invocations/:invocationId', (req, res) => {
  getOwnedSession(req.user.user_id, req.params.sessionId);
  res.json(getInvocationForUser(req.user, req.params.invocationId));
});

export default router;
