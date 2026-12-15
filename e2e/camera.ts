import type { Browser, BrowserContext, BrowserContextOptions } from '@playwright/test';
import { canvasCameraLoop, type CanvasCameraLoop } from './fake-camera.ts';

/**
 * A browser context whose camera shows the invented person from `fake-camera.ts`. Chromium plays
 * the loop as its fake webcam once the page may use the camera. Firefox and WebKit have no fake
 * webcam to point at a file, so their camera is a canvas drawing the same loop: the applicant's
 * page still asks `getUserMedia` for a stream, plays it and captures frames from it as it would
 * from a real camera.
 */
export async function contextWithCamera(
  browser: Browser,
  options: BrowserContextOptions = {},
): Promise<BrowserContext> {
  if (browser.browserType().name() === 'chromium') {
    return browser.newContext({ ...options, permissions: [...(options.permissions ?? []), 'camera'] });
  }
  const context = await browser.newContext(options);
  await context.addInitScript(drawCameraOnCanvas, await canvasCameraLoop());
  return context;
}

/**
 * Runs in the page, before its own scripts: `getUserMedia` answers with a canvas's stream. It is
 * set on the prototype because WebKit can hand the page a fresh `navigator.mediaDevices` later,
 * without anything set on the old one.
 *
 * The pose images are made on the first request, not as the page starts: an image still loading
 * holds back the page's load event, and WebKit on Linux sometimes left those started this early
 * loading, so opening the page waited until the test timed out.
 */
function drawCameraOnCanvas(loop: CanvasCameraLoop): void {
  let loaded: Promise<HTMLImageElement[]> | undefined;
  const loadPoses = () =>
    (loaded ??= Promise.all(
      loop.poses.map(async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return image;
      }),
    ));
  MediaDevices.prototype.getUserMedia = async (constraints) => {
    if (!constraints?.video) throw new DOMException('Requested device not found', 'NotFoundError');
    const poses = await loadPoses();
    const canvas = document.createElement('canvas');
    canvas.width = loop.width;
    canvas.height = loop.height;
    const context = canvas.getContext('2d');
    const startedAt = performance.now();
    const draw = () => {
      const pose = poses[Math.floor((performance.now() - startedAt) / loop.holdMs) % poses.length];
      if (pose) context?.drawImage(pose, 0, 0, loop.width, loop.height);
    };
    draw();
    const timer = setInterval(draw, 1000 / loop.fps);
    const stream = canvas.captureStream(loop.fps);
    for (const track of stream.getTracks()) {
      const stop = track.stop.bind(track);
      track.stop = () => {
        clearInterval(timer);
        stop();
      };
    }
    return stream;
  };
}
