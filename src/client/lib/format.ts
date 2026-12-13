// Formatierung in der aktiven Sprache (Hüllen um src/shared/format.ts für Komponenten).

import * as shared from '../../shared/format';
import { getLanguage } from '../i18n';
import * as filaments from '../../shared/filaments';
import * as model from './model';

export { daysUntil, formatDate, formatDateTime, linkHost } from '../../shared/format';

export const formatBytes = (bytes: number) => shared.formatBytes(bytes, getLanguage());
export const formatNumber = (value: number) => shared.formatNumber(value, getLanguage());
export const formatShortDate = (value: string) => shared.formatShortDate(value, getLanguage());
export const formatRelative = (iso: string) => shared.formatRelative(iso, getLanguage());
export const formatSize = (size: readonly [number, number, number]) => model.formatSize(size, getLanguage());
export const formatVolume = (volumeCm3: number) => model.formatVolume(volumeCm3, getLanguage());
export const formatEuro = (value: number) => filaments.formatEuro(value, getLanguage());
export const plural = (count: number, one: string, other: string) =>
  shared.plural(getLanguage(), count, one, other);
