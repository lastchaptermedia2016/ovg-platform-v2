import { NextResponse } from "next/server";
import { isValidTenantIdentifier } from "@/lib/security/public-ai-limits";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tenantId = searchParams.get("tenant");

  // Only a slug or UUID can ever name a tenant; anything else gets the same
  // console error as a missing id and is never written into the script.
  if (!isValidTenantIdentifier(tenantId)) {
    return new NextResponse('console.error("Chat widget: Missing tenant ID");', {
      headers: { "Content-Type": "application/javascript" },
    });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';
  // Built server-side and inserted as a JSON string literal, never raw text.
  const widgetSrc = `${appUrl}/widget/${encodeURIComponent(tenantId)}`;

  // The "Loader" script that clients paste into their HTML
  const script = `
    (function() {
      function init() {
        const container = document.createElement('div');
        container.id = 'ovg-widget-root';

        const target = document.body || document.documentElement;
        target.appendChild(container);

        const iframe = document.createElement('iframe');
        iframe.src = ${JSON.stringify(widgetSrc)};
        iframe.style.position = 'fixed';
        iframe.style.bottom = '20px';
        iframe.style.right = '20px';
        // Boot at the minimized footprint (56px bubble + 24px margins); the
        // widget posts 'ovg-widget-resize' when it opens or shows a teaser.
        iframe.style.width = '80px';
        iframe.style.height = '80px';
        iframe.style.border = 'none';
        iframe.style.zIndex = '999999';
        iframe.style.colorScheme = 'none';
        iframe.allow = 'microphone';

        container.appendChild(iframe);

        window.addEventListener('message', (event) => {
          const d = event.data;
          if (!d || d.type !== 'ovg-widget-resize') return;
          // Only accept dimension strings; never interpolate anything else
          // into style properties.
          if (typeof d.width !== 'string' || typeof d.height !== 'string') return;
          if (!/^\\d+px$/.test(d.width) || !/^\\d+px$/.test(d.height)) return;
          iframe.style.width = d.width;
          iframe.style.height = d.height;
        });
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
      } else {
        init();
      }
    })();
  `;

  return new NextResponse(script, {
    headers: {
      "Content-Type": "application/javascript",
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
