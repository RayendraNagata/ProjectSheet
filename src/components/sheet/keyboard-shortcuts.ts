'use client';

import { useSyncExternalStore } from 'react';

export interface PlatformInfoLike {
  userAgentDataPlatform?: string;
  platform?: string;
  userAgent?: string;
}

const MAC_PLATFORM_PATTERN = /mac|iphone|ipad|ipod/i;

export function detectMacPlatform(info?: PlatformInfoLike): boolean {
  if (!info) {
    return false;
  }
  const source = info.userAgentDataPlatform || info.platform || info.userAgent || '';
  return MAC_PLATFORM_PATTERN.test(source);
}

export function formatModShortcut(key: string, isMac: boolean): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

export function formatRedoShortcut(isMac: boolean): string {
  return isMac ? '⇧⌘Z' : 'Ctrl+Y';
}

const noopSubscribe = () => () => {};
const getServerIsMac = (): boolean => false;

let cachedClientIsMac: boolean | null = null;

function getClientIsMac(): boolean {
  if (cachedClientIsMac !== null) {
    return cachedClientIsMac;
  }
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  cachedClientIsMac = detectMacPlatform({
    userAgentDataPlatform: nav.userAgentData?.platform,
    platform: nav.platform,
    userAgent: nav.userAgent,
  });
  return cachedClientIsMac;
}

/**
 * Hydration-safe OS modifier detection: SSR renders Ctrl+..., then reconciles
 * to ⌘ on macOS without a mismatch warning or setState-in-useEffect.
 */
export function useIsMacPlatform(): boolean {
  return useSyncExternalStore(noopSubscribe, getClientIsMac, getServerIsMac);
}
