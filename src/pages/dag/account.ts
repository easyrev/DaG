export function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
export const isolationKey = 'gvAccountIsolationEnabledGemini';
export function accountEmail(doc: Document): string | null {
  for (const el of doc.querySelectorAll(
    'a[href*="accounts.google.com"][aria-label*="@"],button[aria-label*="@"],[role="button"][aria-label*="@"],header [data-email],account-switcher [data-email]',
  )) {
    if (
      el.closest(
        'user-query,model-response,main article,message-content,.markdown,conversations-list,.conversation-container,deep-research-immersive-panel',
      )
    )
      continue;
    const email = (el.getAttribute('data-email') || el.getAttribute('aria-label') || '').match(
      /[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i,
    )?.[0];
    if (email) return email.toLowerCase();
  }
  return null;
}
export interface Profiles {
  emailAliases?: Record<string, string>;
  routeAliases?: Record<string, string>;
  profiles?: Record<string, { emailHash?: string }>;
}
export function scopes(path: string, email: string | null, map: Profiles, separate: boolean) {
  const route = path.match(/^\/u\/(\d+)(?:\/|$)/)?.[1];
  const hash = email && hashString(email);
  const alias = route && map.routeAliases?.[route];
  const known = alias && map.profiles?.[alias];
  const account = hash
    ? map.emailAliases?.[hash] ||
      (known && (!known.emailHash || known.emailHash === hash) && alias) ||
      'email:' + hash
    : null;
  const suffix = account ? ':acct:' + hashString(account) : '';
  return {
    folder: separate ? (account ? 'dagFolderData' + suffix : null) : 'dagFolderData',
    personal: account ? 'dag' + suffix : null,
    route: route ? '/u/' + route : '',
  };
}
export type Scope = ReturnType<typeof scopes>;
