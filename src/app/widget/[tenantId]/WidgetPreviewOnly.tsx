'use client';

import { useEffect } from 'react';

/**
 * Rendered instead of the widget when the account is in preview (not paid).
 * It asks the embed loader to shrink the iframe to nothing, so a pasted embed
 * code leaves no empty box on the customer's website.
 */
export default function WidgetPreviewOnly() {
  useEffect(() => {
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'ovg-widget-resize', width: '0px', height: '0px' }, '*');
    }
    console.info('This assistant is in preview. Activate a plan in the console to put it live on your website.');
  }, []);

  return null;
}
