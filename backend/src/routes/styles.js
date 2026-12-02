import express from 'express';
import { all } from '../db.js';
import { getSetting } from '../services/settings.js';

const router = express.Router();

router.get('/', (req, res) => {
  const styles = all('SELECT style_id, name, description, enabled FROM styles WHERE enabled = 1 ORDER BY rowid ASC');
  res.json({
    styles: styles.map((style) => ({
      style_id: style.style_id,
      name: style.name,
      description: style.description,
    })),
    resolutions: getSetting('s5_resolutions') || ['480p', '768p'],
    default_resolution: getSetting('video_resolution_default') || '768p',
  });
});

export default router;
