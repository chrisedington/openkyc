import { devices, type Project } from '@playwright/test';
import { FAKE_CAMERA_PATH } from './fake-camera.ts';

/** Desktop Chromium whose camera plays a generated video of an invented person, for the selfie step. */
export const CHROMIUM_WITH_FAKE_CAMERA: Project = {
  name: 'chromium',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-video-capture=${FAKE_CAMERA_PATH}`,
      ],
    },
  },
};
