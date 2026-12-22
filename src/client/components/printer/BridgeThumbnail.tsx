// Authenticated PNG thumbnail for a bridge job (`GET /api/jobs/{id}/thumbnail`): fetches as Blob with the admin
// token and shows it by an object URL, given back as soon as it is not shown any more. The bridge replaces a job's
// picture some seconds after the upload: `thumbnail_version` then changes, the new one is loaded, and the one before
// stays until it is there (or for good, should it not come).

import { Box } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { BridgeJob } from '../../../shared/bridge';
import { bridgeApi } from '../../api/bridge';
import type { BridgeSettings } from '../../lib/bridge';
import { cn } from '../../lib/cn';

interface BridgeThumbnailProps {
  settings: BridgeSettings;
  job: Pick<BridgeJob, 'id' | 'has_thumbnail' | 'thumbnail_version'>;
  alt: string;
  className?: string;
}

export function BridgeThumbnail({ settings, job, alt, className }: BridgeThumbnailProps) {
  const { id, has_thumbnail: hasThumbnail, thumbnail_version: version } = job;
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!hasThumbnail) return;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const url = URL.createObjectURL(await bridgeApi.jobThumbnail(settings, id, version, { signal }));
      // Decoded before it takes the place of the one before: else there may be an empty frame between the two.
      const image = new Image();
      image.src = url;
      const paintable = await image.decode().then(
        () => true,
        () => false,
      );
      if (paintable && !signal.aborted) setSrc(url);
      else URL.revokeObjectURL(url);
    };
    load().catch(() => {});
    return () => controller.abort();
  }, [settings, id, hasThumbnail, version]);

  // Never the picture of another job, or of one that has none any more.
  useEffect(() => () => setSrc(null), [settings, id, hasThumbnail]);

  useEffect(() => {
    if (src) return () => URL.revokeObjectURL(src);
  }, [src]);

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-field bg-sunk inset-ring inset-ring-line',
        className,
      )}
    >
      {src ? (
        <img src={src} alt={alt} className="size-full object-contain p-1" />
      ) : (
        <Box className="size-6 text-muted" aria-hidden />
      )}
    </div>
  );
}
