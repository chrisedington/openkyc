# @openkyc/vision

Image handling and face checks that run on the OpenKYC server, with no hosted vendor:

- `normaliseUpload` checks an upload really is a JPEG, PNG or WebP image, rotates it upright, caps
  its size and re-encodes it. That drops EXIF, GPS and anything appended after the image.
- `measureQuality` and `qualityProblems` catch blurry, dark, washed-out and low-resolution photos.
- `detectFaces`, `headYaw`, `faceEmbedding` and `faceSimilarity` run the face models.
- `readMrz` reads a passport or ID card MRZ, and `readIdBarcodes` reads ID card barcodes.

All models are described in [MODELS.md](./MODELS.md).

Run `pnpm models:fetch` once before the tests or the server. A missing or altered model raises
`VisionUnavailable`.
