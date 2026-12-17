import { useEffect, useMemo, useState } from 'react';
import {
  MAX_AVATARS_PER_USER,
  type AvatarCatalog,
  type AvatarCreateInput,
  type AvatarGender,
  type AvatarPreviewResponse,
  type AvatarWithPreview,
} from '@tryon/shared';
import { previewAvatarSelection } from '../lib/avatarApi';
import { AvatarPreview } from './AvatarPreview';

interface AvatarCustomizerProps {
  catalog: AvatarCatalog;
  editingAvatar: AvatarWithPreview | null;
  savedCount: number;
  onSave: (input: AvatarCreateInput, editingId?: string) => Promise<void>;
  onCancelEdit: () => void;
}

function suggestBodyTypeClient(
  heightCm: number,
  weightKg: number,
  availableBodyTypes: string[],
): string | undefined {
  const heightM = heightCm / 100;
  if (heightM <= 0 || availableBodyTypes.length === 0) return undefined;
  const bmi = weightKg / (heightM * heightM);
  let target = 'average';
  if (bmi < 19.5) target = 'slim';
  else if (bmi >= 26.5) target = 'heavy';
  return availableBodyTypes.includes(target) ? target : availableBodyTypes[0];
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function AvatarCustomizer({
  catalog,
  editingAvatar,
  savedCount,
  onSave,
  onCancelEdit,
}: AvatarCustomizerProps) {
  const [gender, setGender] = useState<AvatarGender>(catalog.defaults.gender);
  const [bodyType, setBodyType] = useState<string>(catalog.defaults.bodyType);
  const [skinTone, setSkinTone] = useState<string>(catalog.defaults.skinTone);
  const [hairStyle, setHairStyle] = useState<string>(catalog.defaults.hairStyle);
  const [hairColor, setHairColor] = useState<string>(catalog.defaults.hairColor);

  const [heightCm, setHeightCm] = useState<number>(170);
  const [weightKg, setWeightKg] = useState<number>(65);
  const [chestRaw, setChestRaw] = useState<string>('');
  const [waistRaw, setWaistRaw] = useState<string>('');
  const [hipsRaw, setHipsRaw] = useState<string>('');
  const [showOptionalMeasurements, setShowOptionalMeasurements] = useState(false);

  const [preview, setPreview] = useState<AvatarPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editingAvatar) {
      setGender(editingAvatar.gender);
      setBodyType(editingAvatar.body_type);
      setSkinTone(editingAvatar.skin_tone);
      setHairStyle(editingAvatar.hair_style);
      setHairColor(editingAvatar.hair_color);
      setHeightCm(editingAvatar.height_cm);
      setWeightKg(editingAvatar.weight_kg);
      setChestRaw(editingAvatar.chest_cm !== null ? String(editingAvatar.chest_cm) : '');
      setWaistRaw(editingAvatar.waist_cm !== null ? String(editingAvatar.waist_cm) : '');
      setHipsRaw(editingAvatar.hips_cm !== null ? String(editingAvatar.hips_cm) : '');
      setShowOptionalMeasurements(
        editingAvatar.chest_cm !== null ||
          editingAvatar.waist_cm !== null ||
          editingAvatar.hips_cm !== null,
      );
      setError(null);
      return;
    }

    setGender(catalog.defaults.gender);
    setBodyType(catalog.defaults.bodyType);
    setSkinTone(catalog.defaults.skinTone);
    setHairStyle(catalog.defaults.hairStyle);
    setHairColor(catalog.defaults.hairColor);
    setHeightCm(170);
    setWeightKg(65);
    setChestRaw('');
    setWaistRaw('');
    setHipsRaw('');
    setError(null);
  }, [catalog.defaults, editingAvatar]);

  useEffect(() => {
    let cancelled = false;
    setPreviewLoading(true);

    void previewAvatarSelection({
      gender,
      bodyType,
      skinTone,
      hairStyle,
      hairColor,
    })
      .then((res) => {
        if (!cancelled) {
          setPreview(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load avatar preview');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPreviewLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [gender, bodyType, skinTone, hairStyle, hairColor]);

  const selectedToneMeta = useMemo(
    () =>
      catalog.skinTones.find((t) => t.value === skinTone) ?? {
        value: skinTone,
        label: skinTone,
        swatchColor: '#C68B59',
      },
    [catalog.skinTones, skinTone],
  );

  const availableBodyTypeValues = useMemo(
    () => catalog.bodyTypes.map((b) => b.value),
    [catalog.bodyTypes],
  );

  const suggestedBodyType = useMemo(
    () => suggestBodyTypeClient(heightCm, weightKg, availableBodyTypeValues),
    [heightCm, weightKg, availableBodyTypeValues],
  );

  const suggestedBodyTypeLabel = useMemo(
    () => catalog.bodyTypes.find((b) => b.value === suggestedBodyType)?.label ?? suggestedBodyType,
    [catalog.bodyTypes, suggestedBodyType],
  );

  const atLimitForCreate = !editingAvatar && savedCount >= MAX_AVATARS_PER_USER;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || atLimitForCreate) return;

    const chestCm = parseOptionalNumber(chestRaw);
    const waistCm = parseOptionalNumber(waistRaw);
    const hipsCm = parseOptionalNumber(hipsRaw);

    for (const [label, value] of [
      ['Chest', chestCm],
      ['Waist', waistCm],
      ['Hips', hipsCm],
    ] as const) {
      if (value !== null && (Number.isNaN(value) || value < 50 || value > 200)) {
        setError(`${label} measurement must be between 50 and 200 cm.`);
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      await onSave(
        {
          gender,
          bodyType,
          skinTone,
          hairStyle,
          hairColor,
          heightCm,
          weightKg,
          chestCm,
          waistCm,
          hipsCm,
        },
        editingAvatar?.id,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save avatar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {editingAvatar ? 'Edit avatar' : 'Create your avatar'}
          </h2>
          <p className="text-xs text-slate-400">
            Choose appearance for try-on and enter measurements for size advice later.
          </p>
        </div>
        {editingAvatar && (
          <button
            type="button"
            onClick={onCancelEdit}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
          >
            Cancel edit
          </button>
        )}
      </div>

      <div className="grid gap-8 md:grid-cols-[280px_1fr]">
        <div className="flex flex-col items-center gap-3">
          <AvatarPreview
            imageUrl={preview?.imageUrl ?? null}
            isPlaceholder={preview?.isPlaceholder ?? true}
            assetKey={preview?.assetKey ?? `${gender[0]}_${bodyType}_${skinTone}_${hairStyle}`}
            gender={gender}
            bodyType={bodyType}
            skinToneSwatch={selectedToneMeta.swatchColor ?? '#C68B59'}
            skinToneLabel={selectedToneMeta.label}
            loading={previewLoading}
          />
          <p className="text-center text-[11px] text-slate-500">
            Asset key:{' '}
            <code className="font-mono text-slate-400">{preview?.assetKey ?? 'resolving...'}</code>
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
          {/* Gender */}
          <div>
            <span className="block text-xs font-medium text-slate-300">Gender</span>
            <div className="mt-2 grid grid-cols-2 gap-2.5 sm:max-w-xs">
              {catalog.genders.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setGender(option.value as AvatarGender)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    gender === option.value
                      ? 'border-indigo-500 bg-indigo-500/20 text-white'
                      : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* Body type */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">Body type</span>
              {suggestedBodyType && suggestedBodyType !== bodyType && (
                <button
                  type="button"
                  onClick={() => setBodyType(suggestedBodyType)}
                  className="text-[11px] text-indigo-300 underline-offset-2 hover:underline"
                >
                  Suggested from height &amp; weight: {suggestedBodyTypeLabel} (apply)
                </button>
              )}
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2.5">
              {catalog.bodyTypes.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setBodyType(option.value)}
                  className={`rounded-lg border px-3 py-2.5 text-xs font-medium transition ${
                    bodyType === option.value
                      ? 'border-indigo-500 bg-indigo-500/20 text-white'
                      : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* Skin tone */}
          <div>
            <span className="block text-xs font-medium text-slate-300">Skin tone</span>
            <div className="mt-2 flex flex-wrap gap-2.5">
              {catalog.skinTones.map((tone) => (
                <button
                  key={tone.value}
                  type="button"
                  onClick={() => setSkinTone(tone.value)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    skinTone === tone.value
                      ? 'border-indigo-500 bg-indigo-500/20 text-white'
                      : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <span
                    className="h-4 w-4 rounded-full border border-white/20"
                    style={{ backgroundColor: tone.swatchColor ?? '#C68B59' }}
                  />
                  {tone.label}
                </button>
              ))}
            </div>
          </div>

          {/* Hair style (hidden while only 1 option exists) */}
          {catalog.hairStyles.length > 1 && (
            <div>
              <span className="block text-xs font-medium text-slate-300">Hair style</span>
              <div className="mt-2 flex flex-wrap gap-2">
                {catalog.hairStyles.map((style) => (
                  <button
                    key={style.value}
                    type="button"
                    onClick={() => setHairStyle(style.value)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      hairStyle === style.value
                        ? 'border-indigo-500 bg-indigo-500/20 text-white'
                        : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {style.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Hair color (hidden while only 1 option exists) */}
          {catalog.hairColors.length > 1 && (
            <div>
              <span className="block text-xs font-medium text-slate-300">Hair color</span>
              <div className="mt-2 flex flex-wrap gap-2">
                {catalog.hairColors.map((color) => (
                  <button
                    key={color.value}
                    type="button"
                    onClick={() => setHairColor(color.value)}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      hairColor === color.value
                        ? 'border-indigo-500 bg-indigo-500/20 text-white'
                        : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {color.swatchColor && (
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-white/20"
                        style={{ backgroundColor: color.swatchColor }}
                      />
                    )}
                    {color.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Height & Weight sliders */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">Height</span>
                <span className="font-mono text-white">{heightCm} cm</span>
              </div>
              <input
                type="range"
                min={120}
                max={220}
                step={1}
                value={heightCm}
                onChange={(e) => setHeightCm(Number(e.target.value))}
                className="mt-2 w-full accent-indigo-500"
              />
            </label>

            <label className="block rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">Weight</span>
                <span className="font-mono text-white">{weightKg} kg</span>
              </div>
              <input
                type="range"
                min={30}
                max={200}
                step={1}
                value={weightKg}
                onChange={(e) => setWeightKg(Number(e.target.value))}
                className="mt-2 w-full accent-indigo-500"
              />
            </label>
          </div>
          <p className="-mt-3 text-[11px] text-slate-400">
            Used for size suggestions. The preview image does not change.
          </p>

          {/* Optional measurements */}
          <div>
            <button
              type="button"
              onClick={() => setShowOptionalMeasurements((v) => !v)}
              className="text-xs font-medium text-indigo-300 hover:text-indigo-200"
            >
              {showOptionalMeasurements
                ? 'Hide optional measurements'
                : '+ Add optional chest / waist / hips (cm)'}
            </button>

            {showOptionalMeasurements && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="block text-xs">
                  <span className="text-slate-400">Chest (50–200 cm)</span>
                  <input
                    type="number"
                    min={50}
                    max={200}
                    step="0.5"
                    placeholder="Optional"
                    value={chestRaw}
                    onChange={(e) => setChestRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                </label>

                <label className="block text-xs">
                  <span className="text-slate-400">Waist (50–200 cm)</span>
                  <input
                    type="number"
                    min={50}
                    max={200}
                    step="0.5"
                    placeholder="Optional"
                    value={waistRaw}
                    onChange={(e) => setWaistRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                </label>

                <label className="block text-xs">
                  <span className="text-slate-400">Hips (50–200 cm)</span>
                  <input
                    type="number"
                    min={50}
                    max={200}
                    step="0.5"
                    placeholder="Optional"
                    value={hipsRaw}
                    onChange={(e) => setHipsRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          {atLimitForCreate && (
            <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-3 text-xs text-amber-200">
              You have reached the maximum of {MAX_AVATARS_PER_USER} saved avatars. Edit or delete
              an existing avatar to add another.
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-400">
              {savedCount} / {MAX_AVATARS_PER_USER} avatars saved
            </span>
            <button
              type="submit"
              disabled={saving || atLimitForCreate}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingAvatar ? 'Save changes' : 'Save avatar'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
