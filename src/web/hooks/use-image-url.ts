import { useEffect, useState } from 'react';

export function useImageUrl(file: File) {
  const [image, setImage] = useState<{ file: File; url: string }>();
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setImage({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return image?.file === file ? image.url : undefined;
}
