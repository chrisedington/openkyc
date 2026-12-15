import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiFixture, fixturePhoto, type ApiFixture } from './api-test-fixture.ts';

// Attacks on the built-in head-turn challenge, sent through the real face models as a browser
// would. The server's clock is the test's, so frames arrive exactly as far apart as each test says.

type Pose = 'center' | 'left' | 'right';
type Photo = 'front' | 'turned-left' | 'turned-right' | 'someone-else';
interface Answer {
  state: string;
  hint: string;
  acceptedPose?: Pose;
}

// The person's left is the image's right on an unmirrored camera frame.
const PHOTOS: Record<Photo, string> = {
  front: 'person-a-selfie-front',
  'turned-left': 'person-a-facing-image-right',
  'turned-right': 'person-a-facing-image-left',
  'someone-else': 'person-b-portrait',
};
/** As often as the hosted flow sends a frame. */
const FRAME_EVERY_MS = 330;
const turned = (pose: Pose): Photo => (pose === 'left' ? 'turned-left' : 'turned-right');
const other = (pose: Pose): Pose => (pose === 'left' ? 'right' : 'left');

describe('built-in liveness against presentation attacks', () => {
  let api: ApiFixture;
  let now = Date.now();

  beforeAll(async () => {
    api = await createApiFixture();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await api?.drop();
  });

  /** Opens a challenge for a new applicant and returns how to send it frames. */
  async function challenge() {
    vi.useFakeTimers({ toFake: ['Date'] });
    now = Date.now();
    const { applicantToken } = await api.createKycCase(api.keyA);
    const started = await api.server.app.request(`/api/applicant/${applicantToken}/liveness`, {
      method: 'POST',
    });
    expect(started.status).toBe(201);
    const { id, steps } = (await started.json()) as { id: string; steps: Pose[] };
    const answers: Answer[] = [];
    const send = async (photo: Photo, afterMs = FRAME_EVERY_MS): Promise<Answer> => {
      now += afterMs;
      vi.setSystemTime(now);
      const form = new FormData();
      form.set('frame', new File([new Uint8Array(fixturePhoto(PHOTOS[photo]))], 'frame.jpg'));
      const res = await api.server.app.request(`/api/applicant/${applicantToken}/liveness/${id}/frames`, {
        method: 'POST',
        body: form,
      });
      expect(res.status).toBe(200);
      const answer = (await res.json()) as Answer;
      answers.push(answer);
      return answer;
    };
    const accepted = () => answers.flatMap((a) => (a.acceptedPose ? [a.acceptedPose] : []));
    return { steps, send, accepted, last: () => answers.at(-1) };
  }

  it('passes the person turning as asked, as the control for every attack below', async () => {
    const c = await challenge();
    for (const step of c.steps) {
      const frames: Photo[] = step === 'center' ? ['front', 'front'] : ['front', 'front', turned(step)];
      for (const photo of frames) await c.send(photo);
    }
    expect(c.last()).toMatchObject({ state: 'passed', hint: 'done' });
    expect(c.accepted()).toEqual(c.steps);
  });

  it('never passes a photo held still in front of the camera', async () => {
    const c = await challenge();
    for (let i = 0; i < 40; i++) await c.send('front');
    expect(c.accepted()).toEqual(['center']);
    expect(c.last()).toMatchObject({ state: 'active', hint: `turn_${c.steps[1]}` });
  });

  it('does not count a turn the other way', async () => {
    const c = await challenge();
    await c.send('front');
    await c.send('front');
    const asked = c.steps[1]!;
    for (const photo of [
      'front',
      turned(other(asked)),
      turned(other(asked)),
      turned(other(asked)),
    ] as const) {
      await c.send(photo);
    }
    expect(c.accepted()).toEqual(['center']);
    expect(c.last()?.state).toBe('active');
  });

  it('fails when someone else takes over after the first photo', async () => {
    const c = await challenge();
    await c.send('someone-else');
    await c.send('someone-else');
    const asked = c.steps[1]!;
    for (const photo of ['front', 'front', turned(asked)] as const) await c.send(photo);
    expect(c.accepted()).toEqual(['center']);
    expect(c.last()).toMatchObject({ state: 'failed', hint: 'failed' });
  });

  it('does not pass a recording that turns once each way, in the other order', async () => {
    const c = await challenge();
    const [, first, second] = c.steps as [Pose, Pose, Pose];
    // Recorded for the opposite order: the second side first, then the first.
    const recording: Photo[] = ['front', 'front', 'front', turned(second), 'front', 'front', turned(first)];
    for (const photo of recording) await c.send(photo);
    expect(c.last()?.state).toBe('active');
    expect(c.accepted()).not.toEqual(c.steps);
  });

  it('does not count a turn that arrives faster than a head can move', async () => {
    const c = await challenge();
    await c.send('front');
    await c.send('front');
    const asked = c.steps[1]!;
    // Three frames inside 200 ms, then the camera stops.
    await c.send('front', 100);
    await c.send('front', 100);
    await c.send(turned(asked), 100);
    expect(c.accepted()).toEqual(['center']);
  });
});
