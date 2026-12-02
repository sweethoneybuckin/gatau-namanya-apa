export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const DEFAULT_RGB: RgbColor = { r: 255, g: 255, b: 255 };

// Synchronous first-paint hints for bundled covers (eliminates white flash before canvas finishes)
const INITIAL_COLOR_HINTS = new Map<string, RgbColor>([
  ['./assets/albums/channel-orange.jpg', { r: 245, g: 122, b: 28 }],
  ['./assets/albums/lemonade.png', { r: 226, g: 170, b: 64 }],
  ['./assets/albums/mbdtf.jpg', { r: 214, g: 38, b: 56 }],
]);

const colorCache = new Map<string, RgbColor>();

export function getCachedDominantColor(imageUrl: string | null): RgbColor | null {
  if (!imageUrl) return null;
  return colorCache.get(imageUrl) ?? INITIAL_COLOR_HINTS.get(imageUrl) ?? null;
}

/**
 * Extracts a vivid, visually dominant RGB accent color from any album art URL
 * using an offscreen canvas. Automatically boosts overly dark covers so both
 * album glow and music progress bar remain crisp against dark surfaces.
 */
export async function extractDominantColor(imageUrl: string | null): Promise<RgbColor> {
  if (!imageUrl) return DEFAULT_RGB;
  const cached = colorCache.get(imageUrl);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const size = 36;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(DEFAULT_RGB);
          return;
        }

        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        // Quantized hue-weighted bucket scoring: favors prominent chromatic colors
        // while still falling back cleanly to average luminance for monochrome covers.
        const buckets = new Map<
          string,
          { weight: number; rSum: number; gSum: number; bSum: number; count: number }
        >();

        let totalR = 0;
        let totalG = 0;
        let totalB = 0;
        let totalPixels = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 128) continue;

          totalR += r;
          totalG += g;
          totalB += b;
          totalPixels++;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

          // Ignore near-black / near-white borders when searching for vibrant accent
          if (lum < 0.08 || lum > 0.94) continue;

          const qr = Math.floor(r / 24);
          const qg = Math.floor(g / 24);
          const qb = Math.floor(b / 24);
          const key = `${qr}-${qg}-${qb}`;

          // Weight saturated mid-bright colors higher so iconic red/orange/gold covers shine
          const weight = 1 + sat * 4.5 + (1 - Math.abs(lum - 0.52)) * 1.4;
          const existing = buckets.get(key);
          if (existing) {
            existing.weight += weight;
            existing.rSum += r;
            existing.gSum += g;
            existing.bSum += b;
            existing.count += 1;
          } else {
            buckets.set(key, { weight, rSum: r, gSum: g, bSum: b, count: 1 });
          }
        }

        let chosen: RgbColor;
        if (buckets.size > 0) {
          let best = { weight: -1, rSum: 255, gSum: 255, bSum: 255, count: 1 };
          for (const bucket of buckets.values()) {
            if (bucket.weight > best.weight) {
              best = bucket;
            }
          }
          chosen = {
            r: Math.round(best.rSum / best.count),
            g: Math.round(best.gSum / best.count),
            b: Math.round(best.bSum / best.count),
          };
        } else if (totalPixels > 0) {
          chosen = {
            r: Math.round(totalR / totalPixels),
            g: Math.round(totalG / totalPixels),
            b: Math.round(totalB / totalPixels),
          };
        } else {
          chosen = DEFAULT_RGB;
        }

        // Gently lift very dark tones so the progress bar and glow stay vivid on black
        const chosenLum = (0.299 * chosen.r + 0.587 * chosen.g + 0.114 * chosen.b) / 255;
        if (chosenLum < 0.36) {
          const boost = 0.42 / Math.max(0.1, chosenLum);
          chosen = {
            r: Math.min(255, Math.round(chosen.r * boost)),
            g: Math.min(255, Math.round(chosen.g * boost)),
            b: Math.min(255, Math.round(chosen.b * boost)),
          };
        }

        colorCache.set(imageUrl, chosen);
        resolve(chosen);
      } catch {
        resolve(DEFAULT_RGB);
      }
    };

    img.onerror = () => resolve(DEFAULT_RGB);
    img.src = imageUrl;
  });
}

export function rgbCss(c: RgbColor, alpha = 1): string {
  return alpha >= 1
    ? `rgb(${c.r}, ${c.g}, ${c.b})`
    : `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}
