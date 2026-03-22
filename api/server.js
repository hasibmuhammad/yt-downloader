const express   = require('express');
const cors      = require('cors');
const path      = require('path');
const fs        = require('fs');
const os        = require('os');
const { spawn } = require('child_process');

const app  = express();
const PORT = process.env.PORT || 3000;

const YT_DLP = (process.platform === 'win32' && fs.existsSync(path.join(__dirname, '..', 'yt-dlp.exe')))
  ? path.join(__dirname, '..', 'yt-dlp.exe')
  : [
      path.join(__dirname, '..', 'bin', 'yt-dlp'),
      'yt-dlp'
    ].find(p => {
      try { return fs.existsSync(p); } catch { return false; }
    }) || 'yt-dlp';

console.log(`[startup] yt-dlp path: ${YT_DLP}`);
console.log(`[startup] platform: ${process.platform}`);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

function getBaseArgs() {
  const tmpCookies = path.join('/tmp', 'cookies.txt');
  let cookiesReady = false;

  if (process.env.YOUTUBE_COOKIES) {
    try {
      fs.writeFileSync(tmpCookies, process.env.YOUTUBE_COOKIES, 'utf8');
      cookiesReady = true;
      console.log('[cookies] loaded from YOUTUBE_COOKIES env var');
    } catch (e) {
      console.error('[cookies] failed to write from env var:', e.message);
    }
  }

  if (!cookiesReady) {
    const fileCookies = path.join(__dirname, '..', 'cookies.txt');
    if (fs.existsSync(fileCookies)) {
      try {
        fs.copyFileSync(fileCookies, tmpCookies);
        cookiesReady = true;
        console.log('[cookies] loaded from cookies.txt file');
      } catch (e) {
        console.error('[cookies] failed to copy file:', e.message);
      }
    }
  }

  const base = [
    '--no-playlist',
    '--no-cache-dir',
    '--force-ipv4',
    '--extractor-args', 'youtube:player-client=tv,android,web'
  ];

  if (cookiesReady) {
    base.unshift('--cookies', tmpCookies);
  } else {
    console.warn('[cookies] no cookies found — requests may be rate-limited');
  }

  return base;
}

function spawnYtDlp(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(YT_DLP, [...getBaseArgs(), ...args]);
    let out = '', err = '';
    child.stdout.on('data', d => (out += d.toString()));
    child.stderr.on('data', d => (err += d.toString()));
    child.on('error', () => reject(new Error('yt-dlp not found or not executable.')));
    child.on('close', code =>
      code === 0 ? resolve(out) : reject(new Error(err.trim() || `Execution failed (code ${code})`))
    );
  });
}

// Format definitions — single source of truth used by both /api/info and /api/download
const FORMAT_MAP = {
  '720p':  'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]',
  '480p':  'bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=480]+bestaudio/best[height<=480]',
  '360p':  'bestvideo[height<=360][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=360]+bestaudio/best[height<=360]',
  'audio': 'bestaudio[ext=m4a]/bestaudio',
};

app.post('/api/info', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'No URL provided.' });

  try {
    const raw  = await spawnYtDlp(['--dump-json', '--no-warnings', url]);
    const info = JSON.parse(raw);

    const dur  = info.duration || 0;
    const mins = Math.floor(dur / 60);
    const secs = String(Math.floor(dur % 60)).padStart(2, '0');

    const formats = [
      { label: 'MP4 720p',  format: '720p',  quality: '720p'  },
      { label: 'MP4 480p',  format: '480p',  quality: '480p'  },
      { label: 'MP4 360p',  format: '360p',  quality: '360p'  },
      { label: 'MP3 Audio', format: 'audio', quality: 'audio', isAudio: true },
    ];

    res.json({
      title:     info.title,
      thumbnail: info.thumbnail,
      duration:  `${mins}:${secs}`,
      channel:   info.uploader || info.channel || 'Unknown',
      views:     info.view_count ? Number(info.view_count).toLocaleString() : 'N/A',
      formats,
    });
  } catch (err) {
    console.error('[/api/info]', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/download', (req, res) => {
  const { url, format, title, isAudio } = req.query;
  if (!url || !format) return res.status(400).json({ error: 'Missing url or format.' });

  // Resolve format key to actual yt-dlp format string
  const ytFormat = FORMAT_MAP[format] || format;

  const safeTitle = (title || 'video').replace(/[^\w\s\-]/g, '').trim().substring(0, 80) || 'video';
  const ext       = isAudio === 'true' ? 'm4a' : 'mp4';
  const mime      = isAudio === 'true' ? 'audio/mp4' : 'video/mp4';

  res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.${ext}"`);
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Transfer-Encoding', 'chunked');
  req.setTimeout(0);
  res.setTimeout(0);

  const args = ['--format', ytFormat, '--output', '-'];
  if (isAudio === 'true') args.push('--no-post-overwrites');
  args.push(url);

  console.log(`[download] "${safeTitle}" | format key: ${format} | yt-dlp format: ${ytFormat}`);
  const child = spawn(YT_DLP, [...getBaseArgs(), ...args]);

  child.stdout.pipe(res);
  child.stderr.on('data', d => { const l = d.toString().trim(); if (l) console.error('[yt-dlp]', l); });
  child.on('error', err => { console.error('[spawn error]', err.message); if (!res.headersSent) res.status(500).json({ error: 'yt-dlp error.' }); });
  child.on('close', code => { if (code && code !== 0) console.warn('[yt-dlp] exit code', code); });
  req.on('close', () => child.kill());
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    platform: process.platform,
    ytdlp: YT_DLP,
    cookies: process.env.YOUTUBE_COOKIES ? 'env var set ✅' : 'not set ❌'
  });
});

app.listen(PORT, () => {
  console.log(`\n✅  YT Downloader → http://localhost:${PORT}`);
  console.log(`    yt-dlp: ${YT_DLP}\n`);
});

module.exports = app;