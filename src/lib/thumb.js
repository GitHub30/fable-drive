// Poster frames made in the browser, for servers that cannot make thumbnails themselves (no ffmpeg / gd format).
const MAX = 1600;

function toJpeg(source, width, height) {
  const scale = Math.min(1, MAX / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

function videoFrame(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const finish = (blob) => {
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(blob || null);
    };
    const timer = setTimeout(() => finish(null), 15000);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => finish(null);
    video.onloadeddata = () => {
      const target = Math.min(1, (video.duration || 0) / 2);
      if (target > 0 && Math.abs(video.currentTime - target) > 0.05) video.currentTime = target;
      else video.onseeked();
    };
    video.onseeked = async () => {
      if (!video.videoWidth) return finish(null);
      try {
        finish(await toJpeg(video, video.videoWidth, video.videoHeight));
      } catch {
        finish(null);
      }
    };
    video.src = url;
  });
}

async function imageFrame(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const blob = await toJpeg(bitmap, bitmap.width, bitmap.height);
    bitmap.close?.();
    return blob;
  } catch {
    return null;
  }
}

/** JPEG poster for an image or video File, or null when the browser cannot decode it. */
export const makeThumbnail = (file, kind) => (kind === 'video' ? videoFrame(file) : imageFrame(file));
