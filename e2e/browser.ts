import { devices, type Project } from '@playwright/test';
import { FAKE_CAMERA_PATH } from './fake-camera.ts';

const DESKTOP_VIEWPORT = { width: 1440, height: 900 };

/** Desktop Chromium whose camera plays a generated video of an invented person, for the selfie step. */
export const CHROMIUM_WITH_FAKE_CAMERA: Project = {
  name: 'chromium',
  use: {
    ...devices['Desktop Chrome'],
    viewport: DESKTOP_VIEWPORT,
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-video-capture=${FAKE_CAMERA_PATH}`,
      ],
    },
  },
};

/** Firefox and WebKit (Safari's engine) get their camera from `contextWithCamera` in `camera.ts`. */
const PROJECTS: Record<string, Project> = {
  chromium: CHROMIUM_WITH_FAKE_CAMERA,
  firefox: { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: DESKTOP_VIEWPORT } },
  webkit: { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: DESKTOP_VIEWPORT } },
};

/**
 * The browser the suite runs in: `E2E_BROWSER` (chromium, firefox or webkit), Chromium by default.
 * One browser per run, because the journey claims a fresh instance once.
 */
export function e2eBrowserProject(): Project {
  const name = process.env['E2E_BROWSER'] ?? 'chromium';
  const project = PROJECTS[name];
  if (!project)
    throw new Error(`E2E_BROWSER must be one of ${Object.keys(PROJECTS).join(', ')}, not "${name}".`);
  return project;
}
