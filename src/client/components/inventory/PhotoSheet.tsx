// Viewing the photo of an item, taking a new one, choosing one from the gallery or removing it (detail page).

import { ImageOff, LoaderCircle, Trash } from 'lucide-react';
import { useState } from 'react';
import { imageUrl } from '../../../shared/inventory/images';
import type { Item } from '../../../shared/inventory/schemas';
import { useDeleteImage, useUploadImage } from '../../api/inventory/queries';
import { useT } from '../../i18n';
import { formatBytes } from '../../lib/format';
import { compressItemPhoto } from '../../lib/inventory/photo';
import { useOnline } from '../../lib/online';
import { toast } from '../../lib/toast';
import { BottomSheet } from '../BottomSheet';
import { ImagePicker } from './ImagePicker';

export function PhotoSheet({ item, open, onClose }: { item: Item; open: boolean; onClose: () => void }) {
  const t = useT();
  const upload = useUploadImage();
  const remove = useDeleteImage();
  const online = useOnline();
  const [busy, setBusy] = useState<string | null>(null);

  async function pick(file: File) {
    setBusy(t.photo.shrinking);
    let image: Blob;
    try {
      image = await compressItemPhoto(file);
    } catch (err) {
      setBusy(null);
      toast.error(err instanceof Error ? err.message : t.files.photoProcessFailed);
      return;
    }
    setBusy(t.photo.uploading(formatBytes(image.size)));
    try {
      await upload.mutateAsync({ id: item.id, image });
      toast.success(t.photo.saved(formatBytes(image.size)));
      onClose();
    } catch {
      // The global mutation toast shows the error.
    } finally {
      setBusy(null);
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title={t.photo.title}>
      <div className="space-y-4">
        <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-2xl bg-stone-100 dark:bg-stone-800">
          {item.image_key ? (
            <img src={imageUrl(item.image_key)} alt={item.name} className="size-full object-contain" />
          ) : (
            <div className="muted flex flex-col items-center gap-2 text-sm">
              <ImageOff className="size-10" aria-hidden />
              {t.photo.none}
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
            <ImagePicker
              onPick={(f) => void pick(f)}
              disabled={!online}
              disabledReason={t.common.offlineHint}
            />
            {item.image_key && (
              <button
                type="button"
                className="btn btn-ghost w-full text-red-700 dark:text-red-400"
                disabled={!online || remove.isPending}
                title={online ? undefined : t.common.offlineHint}
                onClick={() =>
                  remove.mutate(item.id, {
                    onSuccess: () => {
                      toast.success(t.photo.removed);
                      onClose();
                    },
                  })
                }
              >
                <Trash className="size-5" aria-hidden />
                {t.photo.remove}
              </button>
            )}
            {!online && <p className="muted text-center text-sm">{t.common.offlineHint}</p>}
          </>
        )}
      </div>
    </BottomSheet>
  );
}
