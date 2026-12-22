import { memo, useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import tamilKuthuCover from '../assets/images/tamil_kuthu_cover_1797350805877.jpg';
import tamilMelodyCover from '../assets/images/tamil_melody_cover_1797350805742.jpg';
import tamilRahmanCover from '../assets/images/tamil_rahman_cover_1797350806240.jpg';
import tamilTrendingHero from '../assets/images/tamil_trending_hero_1797350806867.jpg';

const BUNDLED_COVERS: Record<string, string> = {
  '/src/assets/images/tamil_kuthu_cover_1797350805877.jpg': tamilKuthuCover,
  '/src/assets/images/tamil_melody_cover_1797350805742.jpg': tamilMelodyCover,
  '/src/assets/images/tamil_rahman_cover_1797350806240.jpg': tamilRahmanCover,
  '/src/assets/images/tamil_trending_hero_1797350806867.jpg': tamilTrendingHero,
};

export function resolveCoverArtSrc(src?: string): string | undefined {
  if (!src) return src;
  return BUNDLED_COVERS[src] ?? src;
}

interface CoverArtProps {
  src?: string;
  alt: string;
  className?: string;
  accentColor?: string;
  titleHint?: string;
}

export const CoverArt = memo(function CoverArt({
  src,
  alt,
  className = 'w-12 h-12 rounded-md',
  accentColor = '#1DB954',
  titleHint,
}: CoverArtProps) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = resolveCoverArtSrc(src);

  useEffect(() => {
    setFailed(false);
  }, [resolvedSrc]);

  if (!resolvedSrc || failed) {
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
      key={resolvedSrc}
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`object-cover bg-zinc-900 shrink-0 ${className}`}
    />
  );
});
