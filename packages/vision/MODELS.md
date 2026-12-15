# Vision models

OpenKYC reads faces with two small open models. They are not committed to the repository:
`pnpm models:fetch` downloads each from a pinned revision, checks it against the SHA-256 in
`models.json`, and writes it to `packages/vision/models` (or `OPENKYC_MODELS_DIR`). At runtime
each file is hashed again before it is loaded, so a swapped file stops the check rather than
changing its answers.

| Model | Does | Licence | Source |
| --- | --- | --- | --- |
| YuNet (2023mar) | Finds faces and five landmarks | MIT | [OpenCV Zoo](https://huggingface.co/opencv/face_detection_yunet) |
| SFace (2021dec) | Turns a face into 128 numbers for comparison | Apache-2.0 | [OpenCV Zoo](https://huggingface.co/opencv/face_recognition_sface) |

## What they do today

- `detectFaces` finds faces and their eyes, nose and mouth corners. `headYaw` turns the landmarks
  into a rough head-turn measure.
- `faceSimilarity` compares two faces. At or above 0.363, the threshold OpenCV publishes for
  SFace, they count as the same person. The threshold was set on adult faces in photographs and
  has not been measured on OpenKYC's own traffic. On the repository's generated test faces, the
  same person scores 0.65 to 0.78 and a different person 0.23.
- Embeddings stay in memory for one comparison. Nothing in this package stores them.

## What is not here

- **No passive anti-spoofing model.** The small open models we found were trained on
  CelebA-Spoof, which may be used only for non-commercial research, so they are not shipped by
  default. See [ADR 0010](../../docs/decisions/0010-server-side-face-checks.md).
- **No liveness decision.** This package measures faces; it does not decide whether a person
  was present. Nothing here is tested to ISO/IEC 30107-3 (iBeta).

The models run on the CPU through onnxruntime-node, at around 40 ms per image on a laptop core.
