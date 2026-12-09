// Account identity & storage namespace resolution for Gemini Web sessions.

const FNV32_OFFSET = 0x811c9dc5;
const FNV32_PRIME = 0x01000193;

const EMAIL_TOKEN_RE = /[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i;
const ROUTE_USER_RE = /^\/u\/(\d+)(?:\/|$)/;

const CHROME_BADGE_SELECTOR =
  'header [data-email],account-switcher [data-email],a[href*="accounts.google.com"][aria-label*="@"],header button[aria-label*="@"],header [role="button"][aria-label*="@"],account-switcher button[aria-label*="@"]';

const FALLBACK_BADGE_SELECTOR =
  '[data-email],button[aria-label*="@"],[role="button"][aria-label*="@"]';

const THREAD_CONTENT_GUARD =
  'user-query,model-response,main article,message-content,.markdown,conversations-list,.conversation-container,deep-research-immersive-panel';

/**
 * Deterministic 32-bit FNV-1a base-36 digest.
 * Output format is part of the persisted `dag:acct:<digest>` local-storage contract.
 */
export function hashString(value: string): string {
  let digest = FNV32_OFFSET;
  for (let i = 0; i < value.length; i++) {
    digest = Math.imul(digest ^ value.charCodeAt(i), FNV32_PRIME);
  }
  return (digest >>> 0).toString(36);
}

function badgeEmail(node: Element): string | null {
  if (node.closest(THREAD_CONTENT_GUARD)) return null;
  const raw = node.getAttribute('data-email') || node.getAttribute('aria-label') || '';
  return EMAIL_TOKEN_RE.exec(raw)?.[0].toLowerCase() ?? null;
}

function findBadgeEmail(doc: Document, selector: string): string | null {
  const first = doc.querySelector(selector);
  if (!first) return null;
  const email = badgeEmail(first);
  if (email) return email;
  for (const node of doc.querySelectorAll(selector)) {
    if (node === first) continue;
    const candidate = badgeEmail(node);
    if (candidate) return candidate;
  }
  return null;
}

/**
 * Resolves the signed-in Google Account email from top-level chrome controls first,
 * falling back to general interactive badges outside conversation turns.
 */
export function accountEmail(doc: Document): string | null {
  return findBadgeEmail(doc, CHROME_BADGE_SELECTOR) ?? findBadgeEmail(doc, FALLBACK_BADGE_SELECTOR);
}

export interface Profiles {
  emailAliases?: Record<string, string>;
  routeAliases?: Record<string, string>;
  profiles?: Record<string, { emailHash?: string }>;
}

function resolveProfileToken(
  routeIndex: string | undefined,
  emailDigest: string | null,
  registry: Profiles,
): string | null {
  if (!emailDigest) return null;
  const directAlias = registry.emailAliases?.[emailDigest];
  if (directAlias) return directAlias;

  if (routeIndex) {
    const routeProfileId = registry.routeAliases?.[routeIndex];
    const profileMeta = routeProfileId ? registry.profiles?.[routeProfileId] : undefined;
    if (
      routeProfileId &&
      profileMeta &&
      (!profileMeta.emailHash || profileMeta.emailHash === emailDigest)
    ) {
      return routeProfileId;
    }
  }
  return 'email:' + emailDigest;
}

export function scopes(
  pathname: string,
  email: string | null,
  registry: Profiles,
  isolateFolders: boolean,
) {
  const routeIndex = ROUTE_USER_RE.exec(pathname)?.[1];
  const emailDigest = email ? hashString(email) : null;
  const profileToken = resolveProfileToken(routeIndex, emailDigest, registry);
  const bucketSuffix = profileToken ? ':acct:' + hashString(profileToken) : '';

  return {
    folder: isolateFolders
      ? profileToken
        ? 'dagFolderData' + bucketSuffix
        : null
      : 'dagFolderData',
    personal: profileToken ? 'dag' + bucketSuffix : null,
    route: routeIndex ? '/u/' + routeIndex : '',
  };
}

export type Scope = ReturnType<typeof scopes>;
