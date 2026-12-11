// Foto eines Teils ansehen, neu aufnehmen, aus der Galerie wählen oder entfernen (Detailseite).

import { ImageOff, LoaderCircle, Trash } from 'lucide-react';
import { useState } from 'react';
import { imageUrl } from '../../shared/images';
import type { Item } from '../../shared/schemas';
import { useDeleteImage, useUploadImage } from '../api/queries';
import { compressImage, formatKb } from '../lib/image';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ImagePicker } from './ImagePicker';

export function PhotoSheet({ item, open, onClose }: { item: Item; open: boolean; onClose: () => void }) {
  const upload = useUploadImage();
  const remove = useDeleteImage();
  const online = useOnline();
  const [busy, setBusy] = useState<string | null>(null);

  async function pick(file: File) {
    setBusy('Verkleinere Foto …');
    let image: Blob;
    try {
      image = await compressImage(file);
    } catch (err) {
      setBusy(null);
      toast.error(err instanceof Error ? err.message : 'Das Foto konnte nicht verarbeitet werden.');
      return;
    }
    setBusy(`Lade hoch (${formatKb(image.size)}) …`);
    try {
      await upload.mutateAsync({ id: item.id, image });
      toast.success(`Foto gespeichert (${formatKb(image.size)}).`);
      onClose();
    } catch {
      // Den Fehler zeigt der globale Mutation-Toast.
    } finally {
      setBusy(null);
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="Foto">
      <div className="space-y-4">
        <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-2xl bg-stone-100 dark:bg-stone-800">
          {item.image_key ? (
            <img src={imageUrl(item.image_key)} alt={item.name} className="size-full object-contain" />
          ) : (
            <div className="muted flex flex-col items-center gap-2 text-sm">
              <ImageOff className="size-10" aria-hidden />
              Noch kein Foto
            </div>
          )}
        </div>

        {busy ? (
          <p className="flex min-h-12 items-center justify-center gap-2 font-medium" role="status">
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
            {busy}
          </p>
        ) : (
          <>
            <ImagePicker onPick={(f) => void pick(f)} disabled={!online} disabledReason={OFFLINE_HINT} />
            {item.image_key && (
              <button
                type="button"
                className="btn btn-ghost w-full text-red-700 dark:text-red-400"
                disabled={!online || remove.isPending}
                title={online ? undefined : OFFLINE_HINT}
                onClick={() =>
                  remove.mutate(item.id, {
                    onSuccess: () => {
                      toast.success('Foto entfernt.');
                      onClose();
                    },
                  })
                }
              >
                <Trash className="size-5" aria-hidden />
                Foto entfernen
              </button>
            )}
            {!online && <p className="muted text-center text-sm">{OFFLINE_HINT}</p>}
          </>
        )}
      </div>
    </BottomSheet>
  );
}
