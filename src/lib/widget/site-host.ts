/**
 * The host of the website a widget is embedded on, read from the Referer of
 * the widget page request. Neutral module: no database, no framework.
 */

const HOST_PATTERN = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

/**
 * The embedding page's host, lower case and without a port, or null when
 * there is no usable Referer or the page is this app's own (the console
 * preview and the test chat).
 */
export function embeddingSiteHost(referer: string | null, appHost: string | null): string | null {
  if (!referer) return null;
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!HOST_PATTERN.test(host)) return null;

  const own = appHost ? hostWithoutPort(appHost) : null;
  if (own && host === own) return null;
  return host;
}

function hostWithoutPort(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.startsWith('[')) return trimmed.slice(0, trimmed.indexOf(']') + 1);
  return trimmed.replace(/:\d+$/, '').replace(/\.$/, '');
}
