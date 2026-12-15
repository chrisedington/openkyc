import type { Page, Request } from '@playwright/test';

/** The fields of a frame answer the log shows, or '?' for one that is missing or not as expected. */
function frameAnswer(body: unknown): { hint: string; step: string } {
  const field = (key: string): unknown =>
    typeof body === 'object' && body !== null ? Object.getOwnPropertyDescriptor(body, key)?.value : undefined;
  const hint = field('hint');
  const step = field('stepIndex');
  return { hint: typeof hint === 'string' ? hint : '?', step: typeof step === 'number' ? String(step) : '?' };
}

/**
 * Keeps a log of the selfie step: each frame's answer from the server, and which way the face on
 * the camera points, sampled every half second. When the step does not pass, the log says whether
 * frames stopped, came too far apart, or the camera stopped changing pose.
 */
export function traceSelfie(page: Page): { log: () => string; stop: () => void } {
  const started = Date.now();
  const lines: string[] = [];
  const at = () => `${String(Date.now() - started).padStart(6)}ms`;

  const onFrame = (request: Request) => {
    if (!/\/liveness\/[^/?]+\/frames(\?|$)/.test(request.url())) return;
    void request
      .response()
      .then(async (response) => {
        const { hint, step } = frameAnswer(await response?.json().catch(() => null));
        lines.push(`${at()} frame ${response?.status() ?? '-'} ${hint} (step ${step})`);
      })
      .catch(() => undefined);
  };
  page.on('requestfinished', onFrame);

  // Left third against right third of a small copy of the video: the sign follows the head's turn.
  const sample = setInterval(() => {
    void page
      .evaluate(() => {
        const video = document.querySelector('video');
        if (!video || video.videoWidth === 0) return 'no video';
        const canvas = document.createElement('canvas');
        canvas.width = 48;
        canvas.height = 36;
        const context = canvas.getContext('2d');
        if (!context) return 'no canvas';
        context.drawImage(video, 0, 0, 48, 36);
        const pixels = context.getImageData(0, 0, 48, 36).data;
        let left = 0;
        let right = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const x = (i / 4) % 48;
          const light = (pixels[i] ?? 0) + (pixels[i + 1] ?? 0) + (pixels[i + 2] ?? 0);
          if (x < 16) left += light;
          else if (x >= 32) right += light;
        }
        return `camera ${Math.round((left - right) / 1000)} at ${video.currentTime.toFixed(1)}s`;
      })
      .then((seen) => lines.push(`${at()} ${seen}`))
      .catch(() => undefined);
  }, 500);

  const stop = () => {
    clearInterval(sample);
    page.off('requestfinished', onFrame);
  };
  return { log: () => lines.slice(-120).join('\n'), stop };
}
