const express   = require('express');
const cors      = require('cors');
const path      = require('path');
const fs        = require('fs');
const os        = require('os');
const { spawn } = require('child_process');

const app  = express();
const PORT = process.env.PORT || 3000;

// Auto-detect yt-dlp binary (local .exe for Windows, standalone for Linux/Render)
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

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getBaseArgs() {
  let cookiesPath = path.join(__dirname, '..', 'cookies.txt');

  // On Render/Linux, copy cookies to /tmp to ensure write permissions
  if (process.platform !== 'win32' && fs.existsSync(cookiesPath)) {
    const tmpCookies = path.join('/tmp', 'cookies.txt');
    try {
      fs.copyFileSync(cookiesPath, tmpCookies);
      cookiesPath = tmpCookies;
    } catch (e) {
      console.error('Failed to copy cookies to /tmp:', e.message);
    }
  }

  const base = [
    '--no-playlist',
    '--no-cache-dir',
    '--force-ipv4',
    '--extractor-args', 'youtube:player-client=tv,android,web'
  ];

  if (fs.existsSync(cookiesPath)) {
    base.unshift('--cookies', cookiesPath);
    console.log(`[cookies] using: ${cookiesPath}`);
  } else {
    console.warn('[cookies] cookies.txt not found — requests may be rate-limited');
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

// ─── POST /api/info ───────────────────────────────────────────────────────────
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
      { label: 'MP4 720p',  format: '(22/b)[height<=720]', quality: '720p'  },
      { label: 'MP4 480p',  format: '(b)[height<=480]',    quality: '480p'  },
      { label: 'MP4 360p',  format: '(18/b)[height<=360]', quality: '360p'  },
      { label: 'MP3 Audio', format: 'bestaudio[ext=m4a]/bestaudio', quality: 'audio', isAudio: true },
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

// ─── GET /api/download ────────────────────────────────────────────────────────
app.get('/api/download', (req, res) => {
  const { url, format, title, isAudio } = req.query;
  if (!url || !format) return res.status(400).json({ error: 'Missing url or format.' });

  const safeTitle = (title || 'video').replace(/[^\w\s\-]/g, '').trim().substring(0, 80) || 'video';
  const ext       = isAudio === 'true' ? 'm4a' : 'mp4';
  const mime      = isAudio === 'true' ? 'audio/mp4' : 'video/mp4';

  // Prevent proxy/CDN buffering — important for streaming on Render
  res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.${ext}"`);
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Transfer-Encoding', 'chunked');

  // Disable request/response timeouts for downloads
  req.setTimeout(0);
  res.setTimeout(0);

  const args = [
    '--format', format,
    '--output', '-',
  ];

  if (isAudio === 'true') {
    args.push('--no-post-overwrites');
  }

  args.push(url);

  console.log(`[download] "${safeTitle}" | format: ${format}`);
  const child = spawn(YT_DLP, [...getBaseArgs(), ...args]);

  child.stdout.pipe(res);

  child.stderr.on('data', d => {
    const line = d.toString().trim();
    if (line) console.error('[yt-dlp]', line);
  });

  child.on('error', err => {
    console.error('[spawn error]', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'yt-dlp error.' });
  });

  child.on('close', code => {
    if (code && code !== 0) console.warn('[yt-dlp] exit code', code);
  });

  req.on('close', () => child.kill());
});

// ─── Health check (keeps Render free tier warm) ───────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', platform: process.platform, ytdlp: YT_DLP });
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n✅  YT Downloader → http://localhost:${PORT}`);
  console.log(`    yt-dlp: ${YT_DLP}\n`);
});

module.exports = app;