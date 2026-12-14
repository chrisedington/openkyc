/**
 * Shrinks a photo in the browser before it is sent: phone cameras produce 5–12 MB files, and
 * the server reads documents at 2400 pixels at most. Orientation from the camera is applied.
 * Files the browser cannot decode (and PDFs) are sent as they are; the server says if it can't
 * read them.
 */
export async function prepareForUpload(file: File, maxSide = 2400): Promise<Blob> {
  if (!file.type.startsWith('image/')) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return blob ?? file;
}
