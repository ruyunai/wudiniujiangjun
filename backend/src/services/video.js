import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

function runBinary(binary, args) {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const tail = String(stderr || '').split('\n').filter(Boolean).slice(-6).join('\n');
        reject(new Error(`${binary} 执行失败：${tail || error.message}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function ffmpeg(args) {
  return runBinary('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
}

async function hasAudioStream(filePath) {
  const { stdout } = await runBinary('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'a',
    '-show_entries',
    'stream=index',
    '-of',
    'json',
    filePath,
  ]);
  try {
    return (JSON.parse(stdout).streams || []).length > 0;
  } catch {
    return false;
  }
}

async function ensureAudioTrack(inputPath, workDir) {
  if (await hasAudioStream(inputPath)) {
    return inputPath;
  }
  const outputPath = path.join(workDir, `silent-${path.basename(inputPath)}`);
  await ffmpeg([
    '-i',
    inputPath,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    '-movflags',
    '+faststart',
    outputPath,
  ]);
  return outputPath;
}

export async function concatSegments({ inputPaths, outputPath, width, height, fps }) {
  const workDir = path.dirname(outputPath);
  const prepared = [];
  for (const inputPath of inputPaths) {
    prepared.push(await ensureAudioTrack(inputPath, workDir));
  }
  const args = [];
  for (const input of prepared) {
    args.push('-i', input);
  }
  const videoFilters = prepared
    .map(
      (_, index) =>
        `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}[v${index}]`,
    )
    .join(';');
  const audioFilters = prepared
    .map(
      (_, index) =>
        `[${index}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[a${index}]`,
    )
    .join(';');
  const concatInputs = prepared.map((_, index) => `[v${index}][a${index}]`).join('');
  const filter = `${videoFilters};${audioFilters};${concatInputs}concat=n=${prepared.length}:v=1:a=1[outv][outa]`;
  args.push(
    '-filter_complex',
    filter,
    '-map',
    '[outv]',
    '-map',
    '[outa]',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    outputPath,
  );
  await ffmpeg(args);
}

export async function makeKenBurns({ imagePath, outputPath, width, height, fps, durationSeconds }) {
  const big = path.join(path.dirname(outputPath), `kenburns-source-${Date.now()}.png`);
  await sharp(imagePath)
    .resize(width * 2, height * 2, { fit: 'contain', background: '#f2f2f2' })
    .png()
    .toFile(big);
  const frames = Math.max(1, Math.round(durationSeconds * fps));
  const filter = [
    `scale=${width * 2}:${height * 2}`,
    `zoompan=z='min(zoom+0.0009,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`,
    'setsar=1',
  ].join(',');
  await ffmpeg([
    '-loop',
    '1',
    '-i',
    big,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-vf',
    filter,
    '-t',
    String(durationSeconds),
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    outputPath,
  ]);
  fs.rmSync(big, { force: true });
}

export async function makeVertical({ inputPath, outputPath, width, height, fps }) {
  const filter = `scale=-2:${height},crop=${width}:${height},setsar=1,fps=${fps}`;
  const args = ['-i', inputPath, '-vf', filter, '-map', '0:v:0'];
  if (await hasAudioStream(inputPath)) {
    args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k');
  }
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    outputPath,
  );
  await ffmpeg(args);
}

export async function extractCover({ videoPath, outputPath, atSeconds = 0.5 }) {
  await ffmpeg(['-ss', String(atSeconds), '-i', videoPath, '-frames:v', '1', '-q:v', '2', '-an', outputPath]);
}

export async function probeDuration(videoPath) {
  const { stdout } = await runBinary('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    videoPath,
  ]);
  const value = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(value)) {
    throw new Error('无法读取视频时长');
  }
  return value;
}
