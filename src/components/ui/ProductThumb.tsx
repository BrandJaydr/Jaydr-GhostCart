import { SafeImage } from './SafeImage';

/** Square product image with a neutral placeholder when the supplier has none or it fails to load. */
export function ProductThumb({ src, alt, size = 48 }: { src: string | null | undefined; alt: string; size?: number }) {
  return (
    <SafeImage
      src={src}
      alt={alt}
      width={size}
      height={size}
      className="shrink-0 rounded-xl bg-island-muted object-cover"
      style={{ width: size, height: size }}
    />
  );
}
