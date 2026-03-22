const urlInput     = document.getElementById('url-input');
const fetchBtn     = document.getElementById('fetch-btn');
const clearBtn     = document.getElementById('clear-btn');
const errorMsg     = document.getElementById('error-msg');
const infoCard     = document.getElementById('info-card');
const thumbnail    = document.getElementById('thumbnail');
const durationBadge= document.getElementById('duration-badge');
const videoTitle   = document.getElementById('video-title');
const videoChannel = document.getElementById('video-channel');
const videoViews   = document.getElementById('video-views');
const formatGrid   = document.getElementById('format-grid');
const downloadBtn  = document.getElementById('download-btn');
const toast        = document.getElementById('download-toast');
const toastMsg     = document.getElementById('toast-msg');

let selectedFormat = null;
let currentVideoUrl = '';
let currentTitle = '';

// Show/hide clear button
urlInput.addEventListener('input', () => {
  clearBtn.style.display = urlInput.value ? 'block' : 'none';
});

clearBtn.addEventListener('click', () => {
  urlInput.value = '';
  clearBtn.style.display = 'none';
  urlInput.focus();
  hideError();
});

// Paste support
urlInput.addEventListener('paste', () => {
  setTimeout(() => {
    clearBtn.style.display = urlInput.value ? 'block' : 'none';
  }, 50);
});

// Enter key triggers fetch
urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fetchBtn.click();
});

// Fetch video info
fetchBtn.addEventListener('click', async () => {
  const url = urlInput.value.trim();
  if (!url) {
    showError('Please paste a YouTube URL first.');
    return;
  }
  if (!isValidYouTubeUrl(url)) {
    showError('That doesn\'t look like a YouTube URL. Please check and try again.');
    return;
  }

  setFetchLoading(true);
  hideError();
  infoCard.hidden = true;

  try {
    const res = await fetch('/api/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();

    if (!res.ok) {
      showError(data.error || 'Failed to fetch video info.');
      return;
    }

    renderVideoCard(url, data);
  } catch (err) {
    showError('Could not connect to server. Make sure the server is running.');
  } finally {
    setFetchLoading(false);
  }
});

function renderVideoCard(url, data) {
  currentVideoUrl = url;
  currentTitle = data.title;
  selectedFormat = null;

  thumbnail.src = data.thumbnail;
  thumbnail.alt = data.title;
  durationBadge.textContent = data.duration;
  videoTitle.textContent = data.title;
  videoChannel.textContent = '📺 ' + data.channel;
  videoViews.textContent = '👁 ' + data.views + ' views';

  // Build format chips
  formatGrid.innerHTML = '';
  data.formats.forEach((f) => {
    const chip = document.createElement('button');
    chip.className = 'format-chip' + (f.isAudio ? ' audio-chip' : '');
    chip.dataset.format = f.format;
    chip.dataset.isAudio = f.isAudio ? 'true' : 'false';
    chip.innerHTML = `<span class="chip-icon">${f.isAudio ? '🎵' : '🎬'}</span>${f.label}`;
    chip.addEventListener('click', () => selectFormat(chip, f));
    formatGrid.appendChild(chip);
  });

  downloadBtn.disabled = true;
  infoCard.hidden = false;
  infoCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function selectFormat(chip, format) {
  document.querySelectorAll('.format-chip').forEach(c => c.classList.remove('selected'));
  chip.classList.add('selected');
  selectedFormat = format;
  downloadBtn.disabled = false;
}

// Download
downloadBtn.addEventListener('click', () => {
  if (!selectedFormat || !currentVideoUrl) return;

  const params = new URLSearchParams({
    url: currentVideoUrl,
    format: selectedFormat.format,
    title: currentTitle,
    isAudio: selectedFormat.isAudio ? 'true' : 'false',
  });

  showToast('⬇️ Starting download… this may take a moment.');

  const link = document.createElement('a');
  link.href = `/api/download?${params}`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => hideToast(), 5000);
});

// Helpers
function isValidYouTubeUrl(url) {
  return /^(https?:\/\/)?(www\.)?(youtube\.com\/(watch\?v=|shorts\/)|youtu\.be\/).+/.test(url);
}

function setFetchLoading(loading) {
  fetchBtn.disabled = loading;
  fetchBtn.querySelector('.btn-text').hidden = loading;
  fetchBtn.querySelector('.btn-spinner').hidden = !loading;
}

function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.hidden = false;
}
function hideError() {
  errorMsg.hidden = true;
  errorMsg.textContent = '';
}

function showToast(msg) {
  toastMsg.textContent = msg;
  toast.hidden = false;
}
function hideToast() {
  toast.hidden = true;
}
