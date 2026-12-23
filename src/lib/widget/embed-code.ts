/**
 * The one place that builds the embed code a client pastes into their site.
 *
 * Both consoles (the client's "Install on your website" card and the
 * reseller's Deployment Studio) use it, so the code always points at this
 * deployment's own /widget/embed loader and never at a fixed domain.
 * Neutral module: imports nothing from the client or reseller surfaces.
 */

/** Address of the loader script for one tenant, on the given app origin. */
export function widgetEmbedSrc(appUrl: string, tenantId: string): string {
  const origin = appUrl.replace(/\/+$/, '');
  return `${origin}/widget/embed?tenant=${encodeURIComponent(tenantId)}`;
}

/** Plain HTML: one script tag, pasted before the closing </body> tag. */
export function widgetEmbedHtml(appUrl: string, tenantId: string): string {
  return `<script src="${widgetEmbedSrc(appUrl, tenantId)}" async></script>`;
}

/** Next.js: the same loader through next/script. Nothing to install. */
export function widgetEmbedNextJs(appUrl: string, tenantId: string): string {
  return [
    `// Add this component to your root layout.tsx`,
    `import Script from "next/script";`,
    ``,
    `export default function ChatWidget() {`,
    `  return (`,
    `    <Script`,
    `      src="${widgetEmbedSrc(appUrl, tenantId)}"`,
    `      strategy="lazyOnload"`,
    `    />`,
    `  );`,
    `}`,
  ].join('\n');
}

/** The app origin in the browser: the configured public URL, else this page's. */
export function browserAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || window.location.origin;
}
