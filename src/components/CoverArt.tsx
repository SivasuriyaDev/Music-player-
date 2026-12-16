import { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';

interface CoverArtProps {
  src?: string;
  alt: string;
  className?: string;
  accentColor?: string;
  titleHint?: string;
}

export function CoverArt({
  src,
  alt,
  className = 'w-12 h-12 rounded-md',
  accentColor = '#1DB954',
  titleHint,
}: CoverArtProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`relative overflow-hidden flex items-center justify-center bg-zinc-900 border border-white/10 shrink-0 ${className}`}
        style={{
          background: `radial-gradient(circle at 25% 20%, ${accentColor}38, transparent 65%), linear-gradient(145deg, #18181b 0%, #09090b 100%)`,
        }}
        aria-label={alt}
      >
        <Disc3 className="w-1/2 h-1/2 text-zinc-300/80" strokeWidth={1.5} />
        {titleHint ? (
          <span className="sr-only">{titleHint}</span>
        ) : null}
      </div>
    );
  }

  return (
    <img
      key={src}
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={`object-cover bg-zinc-900 shrink-0 ${className}`}
    />
  );
}
