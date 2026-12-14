// Two ways to a photo: the camera (opens the rear camera directly) or the gallery.

import { Camera, Images } from 'lucide-react';
import { useRef, type ChangeEvent } from 'react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';

interface ImagePickerProps {
  onPick: (file: File) => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Stacked instead of side by side (for narrow columns). */
  stacked?: boolean;
  className?: string;
}

export function ImagePicker({ onPick, disabled, disabledReason, stacked, className }: ImagePickerProps) {
  const t = useT();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  function handle(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // the same file can be chosen again
    if (file) onPick(file);
  }

  return (
    <div className={cn('grid gap-2', stacked ? 'grid-cols-1' : 'grid-cols-2', className)}>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => cameraRef.current?.click()}
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
      >
        <Camera className="size-5" aria-hidden />
        {t.photo.camera}
      </button>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => galleryRef.current?.click()}
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
      >
        <Images className="size-5" aria-hidden />
        {t.photo.gallery}
      </button>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handle}
        aria-label={t.photo.take}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handle}
        aria-label={t.photo.choose}
      />
    </div>
  );
}
