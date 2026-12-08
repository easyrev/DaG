import type { ConversationReference } from './folder-types';

const ROUTE_ID_PATTERN = /\/(?:app|gem\/[^/?#]+)\/([^/?#]+)/;

export function normalizeConversationId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace(/^c_/i, '');
  return cleaned.length > 0 ? cleaned : null;
}

export function extractConversationIdFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const withoutQuery = href.split(/[?#]/, 1)[0] ?? '';
  const pathPart = /^[a-z][a-z0-9+.-]*:\/\//i.test(withoutQuery)
    ? withoutQuery.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '')
    : withoutQuery;
  const hit = ROUTE_ID_PATTERN.exec(pathPart.startsWith('/') ? pathPart : '/' + pathPart);
  return hit ? normalizeConversationId(hit[1]) : null;
}

export function resolveConversationRouteId(
  href: string | null | undefined,
  fallbackId: string | null | undefined,
): string | null {
  return extractConversationIdFromHref(href) ?? normalizeConversationId(fallbackId);
}

export function conversationKeys(entry: ConversationReference): string[] {
  const storedKey = normalizeConversationId(entry.conversationId);
  const urlKey = extractConversationIdFromHref(entry.url);
  if (storedKey && urlKey && storedKey !== urlKey) return [storedKey, urlKey];
  if (storedKey) return [storedKey];
  return urlKey ? [urlKey] : [];
}

export function isSameConversation(candidateId: string, entry: ConversationReference): boolean {
  const key = normalizeConversationId(candidateId);
  if (!key) return false;
  const storedKey = normalizeConversationId(entry.conversationId);
  if (storedKey === key) return true;
  return extractConversationIdFromHref(entry.url) === key;
}
