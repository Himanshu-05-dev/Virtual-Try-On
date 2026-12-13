import { useEffect, useState } from 'react';
import type { AvatarGender } from '@tryon/shared';

interface AvatarPreviewProps {
  imageUrl: string | null;
  isPlaceholder: boolean;
  assetKey: string;
  gender: AvatarGender;
  bodyType: string;
  skinToneSwatch: string;
  skinToneLabel: string;
  loading?: boolean;
}

export function AvatarPreview({
  imageUrl,
  isPlaceholder,
  assetKey,
  gender,
  bodyType,
  skinToneSwatch,
  skinToneLabel,
  loading = false,
}: AvatarPreviewProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const showRealImage = Boolean(imageUrl) && !isPlaceholder && !imgFailed;

  const torsoWidth = bodyType === 'slim' ? 42 : bodyType === 'heavy' ? 68 : 54;
  const shoulderWidth = gender === 'male' ? torsoWidth + 14 : torsoWidth + 4;
  const hipWidth = gender === 'female' ? torsoWidth + 12 : torsoWidth;

  return (
    <div className="relative flex aspect-[3/4] w-full max-w-[280px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 p-4">
      {showRealImage && imageUrl ? (
        <img
          src={imageUrl}
          alt={`${gender} ${bodyType} ${skinToneLabel} avatar`}
          onError={() => setImgFailed(true)}
          className="h-full w-full rounded-xl object-contain"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-between py-2">
          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-amber-300 uppercase">
            Placeholder
          </span>

          <svg
            viewBox="0 0 180 260"
            className="h-52 w-full"
            role="img"
            aria-label={`Placeholder ${gender} ${bodyType} ${skinToneLabel} avatar`}
          >
            {/* Head */}
            <circle cx="90" cy="40" r="20" fill={skinToneSwatch} />
            {/* Hair cap */}
            <path d="M70 36 C70 18, 110 18, 110 36 C103 26, 77 26, 70 36 Z" fill="#1C1917" />
            {/* Neck */}
            <rect x="83" y="58" width="14" height="12" rx="4" fill={skinToneSwatch} />
            {/* Torso */}
            <path
              d={`M ${90 - shoulderWidth / 2} 72 L ${90 + shoulderWidth / 2} 72 L ${90 + hipWidth / 2} 145 L ${90 - hipWidth / 2} 145 Z`}
              fill="#334155"
              stroke="#475569"
              strokeWidth="2"
            />
            {/* Arms */}
            <line
              x1={90 - shoulderWidth / 2}
              y1="76"
              x2={90 - shoulderWidth / 2 - 14}
              y2="142"
              stroke={skinToneSwatch}
              strokeWidth="10"
              strokeLinecap="round"
            />
            <line
              x1={90 + shoulderWidth / 2}
              y1="76"
              x2={90 + shoulderWidth / 2 + 14}
              y2="142"
              stroke={skinToneSwatch}
              strokeWidth="10"
              strokeLinecap="round"
            />
            {/* Legs */}
            <line
              x1={90 - hipWidth / 4}
              y1="145"
              x2={90 - hipWidth / 4 - 4}
              y2="232"
              stroke="#1E293B"
              strokeWidth="15"
              strokeLinecap="round"
            />
            <line
              x1={90 + hipWidth / 4}
              y1="145"
              x2={90 + hipWidth / 4 + 4}
              y2="232"
              stroke="#1E293B"
              strokeWidth="15"
              strokeLinecap="round"
            />
            {/* Feet */}
            <ellipse cx={90 - hipWidth / 4 - 4} cy="238" rx="9" ry="5" fill={skinToneSwatch} />
            <ellipse cx={90 + hipWidth / 4 + 4} cy="238" rx="9" ry="5" fill={skinToneSwatch} />
          </svg>

          <div className="text-center">
            <p className="font-mono text-[11px] text-slate-400">{assetKey}</p>
            <p className="mt-0.5 text-[10px] text-slate-500">
              Sync PNG previews via <code className="font-mono">npm run assets:sync</code>
            </p>
          </div>
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/50 backdrop-blur-[1px]">
          <span className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-slate-200 shadow">
            Updating preview...
          </span>
        </div>
      )}
    </div>
  );
}
