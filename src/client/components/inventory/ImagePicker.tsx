// Zwei Wege zum Foto: Kamera (Rückkamera direkt öffnen) oder Galerie.

import { Camera, Images } from 'lucide-react';
import { useRef, type ChangeEvent } from 'react';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';

interface ImagePickerProps {
  onPick: (file: File) => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Untereinander statt nebeneinander (für schmale Spalten). */
  stacked?: boolean;
  className?: string;
}

export function ImagePicker({ onPick, disabled, disabledReason, stacked, className }: ImagePickerProps) {
  const t = useT();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  function handle(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // dieselbe Datei erneut wählbar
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
