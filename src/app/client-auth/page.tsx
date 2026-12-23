'use client';

import ClientAuthCard from '@/components/auth/ClientAuthCard';
import { PLATFORM_BRAND } from '@/config/platform-brand';

export default function ClientAuthPage() {

  return (
    <div className="flex min-h-screen w-full items-center justify-center p-4">
      {/* Production Excellence: Fixed Branding Header */}
      <header className="fixed top-0 left-0 right-0 z-20 bg-black/40 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex justify-between items-center">
          {/* Platform wordmark (from src/config/platform-brand.ts). This page is
              reached before the client's reseller is known, so it carries the
              platform brand; the console itself shows the reseller's brand. */}
          <div className="flex items-center gap-1 font-agrandir">
            <span className="text-zinc-200 font-medium tracking-widest text-[10px] uppercase">
              {PLATFORM_BRAND.wordmark.lead}
            </span>
            <span className="text-yellow-400 animate-pulse font-bold text-[10px] tracking-wider uppercase">
              {PLATFORM_BRAND.wordmark.accent}
            </span>
          </div>

          <span className="text-cyan-400 text-[10px] font-semibold tracking-widest uppercase whitespace-nowrap font-agrandir">
            CLIENT LOGIN
          </span>
        </div>
      </header>

      <div className="w-full max-w-md px-4 sm:px-6 relative z-10">
        <div className="bg-white/10 backdrop-blur-xl border border-white/20 rounded-2xl shadow-2xl overflow-hidden">
          {/* Client Auth Card */}
          <div className="p-8">
            <ClientAuthCard />
          </div>
        </div>
      </div>
    </div>
  );
}