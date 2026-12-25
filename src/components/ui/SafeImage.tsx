'use client';
/* eslint-disable @next/next/no-img-element -- supplier images come from arbitrary hosts */
import { useState } from 'react';
import { ImageOff } from 'lucide-react';

/** <img> that swaps to a neutral placeholder when the URL is missing or fails to load. */
export function SafeImage({
  src,
  alt,
  className,
  style,
  width,
  height,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  width?: number;
  height?: number;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <span
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
        className={`inline-flex items-center justify-center bg-island-muted text-muted-foreground ${className ?? ''}`}
        style={style}
      >
        <ImageOff className="h-1/3 max-h-8 w-1/3 max-w-8 min-h-4 min-w-4" />
      </span>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading="lazy"
      onError={() => setFailedSrc(src)}
      className={className}
      style={style}
    />
  );
}
