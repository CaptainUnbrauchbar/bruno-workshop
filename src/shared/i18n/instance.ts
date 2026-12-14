// Settings of the instance from app.config.ts (inserted by vite.config.ts when building, in tests by
// vitest.config.ts). Applies in the client, in the Worker and in tests.

import type { InstanceConfig } from './appNames';

declare const __APP_CONFIG__: InstanceConfig;

export const INSTANCE: InstanceConfig = __APP_CONFIG__;

/** Default language: before sign-in, for accounts without a choice, for requests without `Accept-Language`. */
export const DEFAULT_LANGUAGE = INSTANCE.language;
