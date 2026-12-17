// Authenticated PNG thumbnail for a bridge job (`GET /api/jobs/{id}/thumbnail`): fetches as Blob with the admin
// token, converts to an object URL, and always revokes the URL on unmount or job change.

import { Box } from 'lucide-react';
import { useEffect, useState } from 'react';
import { bridgeApi } from '../../api/bridge';
import type { BridgeSettings } from '../../lib/bridge';
import { cn } from '../../lib/cn';

interface BridgeThumbnailProps {
  settings: BridgeSettings;
  jobId: number;
  hasThumbnail: boolean;
  alt: string;
  className?: string;
}

export function BridgeThumbnail({ settings, jobId, hasThumbnail, alt, className }: BridgeThumbnailProps) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!hasThumbnail) {
      setSrc(null);
      return;
    }

    const controller = new AbortController();
    let objectUrl: string | null = null;
    let cancelled = false;

    bridgeApi
      .jobThumbnail(settings, jobId, { signal: controller.signal })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setSrc(null);
      });

    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
      setSrc(null);
    };
  }, [settings, jobId, hasThumbnail]);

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
