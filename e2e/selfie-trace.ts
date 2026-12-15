import type { Page, Request } from '@playwright/test';
import { CANVAS_CAMERA_STATE, type CanvasCameraState } from './camera.ts';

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

  // Left third against right third of a small copy of a picture: the sign follows the head's turn.
  // The video is what the page sees; the canvas camera (Firefox and WebKit) is what was drawn.
  let sizesLogged = false;
  const sample = setInterval(() => {
    void page
      .evaluate((stateKey) => {
        const signature = (source: CanvasImageSource): string => {
          const copy = document.createElement('canvas');
          copy.width = 48;
          copy.height = 36;
          const context = copy.getContext('2d');
          if (!context) return '?';
          context.drawImage(source, 0, 0, 48, 36);
          const pixels = context.getImageData(0, 0, 48, 36).data;
          let left = 0;
          let right = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            const x = (i / 4) % 48;
            const light = (pixels[i] ?? 0) + (pixels[i + 1] ?? 0) + (pixels[i + 2] ?? 0);
            if (x < 16) left += light;
            else if (x >= 32) right += light;
          }
          return String(Math.round((left - right) / 1000));
        };
        const video = document.querySelector('video');
        const seen =
          !video || video.videoWidth === 0
            ? 'no video'
            : `video ${signature(video)} at ${video.currentTime.toFixed(1)}s`;
        const camera = Object.getOwnPropertyDescriptor(window, stateKey)?.value as
          CanvasCameraState | undefined;
        if (!camera?.canvas) return { line: `camera ${seen}`, sizes: '' };
        const drawn = `canvas ${signature(camera.canvas)} pose ${camera.pose} draws ${camera.draws}`;
        return {
          line: `camera ${seen}, ${drawn}, calls ${camera.calls} stops ${camera.stops}`,
          sizes: camera.sizes,
        };
      }, CANVAS_CAMERA_STATE)
      .then(({ line, sizes }) => {
        if (sizes && !sizesLogged) {
          sizesLogged = true;
          lines.push(`${at()} pose image widths ${sizes}`);
        }
        lines.push(`${at()} ${line}`);
      })
      .catch(() => undefined);
  }, 500);

  const stop = () => {
    clearInterval(sample);
    page.off('requestfinished', onFrame);
  };
  // The start says how the step began, the end how it stalled.
  const log = () =>
    (lines.length <= 160
      ? lines
      : [...lines.slice(0, 40), `… ${lines.length - 160} lines …`, ...lines.slice(-120)]
    ).join('\n');
  return { log, stop };
}
