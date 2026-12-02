export interface OcrResult {
  text: string;
  wasDarkInverted: boolean;
  engineLabel: string;
}

/**
 * Smart image pre-processing before OCR:
 * 1. Computes average luminance -> automatically inverts dark-mode screenshots to black-on-white.
 * 2. Upscales small UI screenshots (up to 2.5x) and boosts contrast grayscale for crisp character edges.
 */
export async function preprocessImageForOcr(
  source: Blob | File | string
): Promise<{ canvas: HTMLCanvasElement; wasDarkInverted: boolean }> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = url;
    });

    // Sample average luminance to detect dark-mode screenshots
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 48;
    sampleCanvas.height = 48;
    const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    let avgLum = 200;
    if (sampleCtx) {
      sampleCtx.drawImage(img, 0, 0, 48, 48);
      const pixels = sampleCtx.getImageData(0, 0, 48, 48).data;
      let lumSum = 0;
      const count = pixels.length / 4;
      for (let i = 0; i < pixels.length; i += 4) {
        lumSum += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
      }
      avgLum = lumSum / Math.max(1, count);
    }
    const wasDarkInverted = avgLum < 122;

    // Smart upscale for small UI text (capped cleanly at 2200px)
    const scale = Math.min(2.5, 2200 / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const targetW = Math.max(1, Math.round(img.naturalWidth * Math.max(1, scale)));
    const targetH = Math.max(1, Math.round(img.naturalHeight * Math.max(1, scale)));

    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = targetH;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas context unavailable');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.filter = wasDarkInverted
      ? 'invert(1) grayscale(1) contrast(1.45) brightness(1.06)'
      : 'grayscale(1) contrast(1.38) brightness(1.04)';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return { canvas: out, wasDarkInverted };
  } finally {
    if (typeof source !== 'string') {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * Lazily loads OCR worker strictly on demand (0 KB in initial bundle, 0 MB RAM when idle)
 * and runs on the pre-processed canvas.
 */
export async function extractTextFromImage(
  source: Blob | File | string,
  onProgress?: (pct: number) => void
): Promise<OcrResult> {
  const { canvas, wasDarkInverted } = await preprocessImageForOcr(source);
  const Tesseract = await import('tesseract.js');

  const result = await Tesseract.recognize(canvas, 'eng', {
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });

  const cleaned = result.data.text
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    text: cleaned,
    wasDarkInverted,
    engineLabel: wasDarkInverted
      ? 'Smart Pre-Process (Dark Invert + 2.5x)'
      : 'Smart Pre-Process (2.5x Contrast)',
  };
}

/**
 * Captures a single crisp frame from the user's screen via getDisplayMedia for instant scanning.
 */
export async function captureScreenFrameBlob(): Promise<Blob | null> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Screen capture is not supported in this browser.');
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 15 } },
    audio: false,
  });
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((r) => window.setTimeout(r, 140));

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0);

    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    );
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}
