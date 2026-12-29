import { apiResponse, responseError } from './api';
import { ownedArtifactUrl } from './attachment-url';

export async function copyImage(url: string) {
  if (!ownedArtifactUrl(url)) throw new Error('This image is unavailable.');
  const png = (async () => {
    const response = await apiResponse(url);
    if (!response.ok) throw await responseError(response);
    const blob = await response.blob();
    if (!/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(blob.type))
      throw new Error('Download this image to use its original format.');
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image copying is unavailable.');
      context.drawImage(bitmap, 0, 0);
      return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error('The image could not be copied.'))),
          'image/png',
        ),
      );
    } finally {
      bitmap.close();
    }
  })();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
