"use client";

import { useCallback, useRef, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PLATFORM_BRAND } from "@/config/platform-brand";
import { BrandMark } from "./BrandMark";

/**
 * Homepage header: the brand, section links and the two login entry points.
 * The login links keep their welcome sounds and routes from the previous page.
 */
export function HomeHeader() {
  const router = useRouter();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const { routes } = PLATFORM_BRAND;

  const handleResellerClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        audioRef.current = null;
      }

      const audio = new Audio("/ElevenLabs6.mp3");
      audioRef.current = audio;
      audio.play().catch((error) => {
        console.warn("Reseller access audio failed to play:", error);
      });

      setTimeout(() => {
        router.push(routes.resellerLogin);
      }, 150);
    },
    [router, routes.resellerLogin],
  );

  const handleClientClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();

      const audio = new Audio("/clientsloginwelcom.mp3");
      audio.play().catch(() => {
        console.log("Playback deferred by browser policy");
      });

      setTimeout(() => {
        router.push(routes.clientLogin);
      }, 150);
    },
    [router, routes.clientLogin],
  );

  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-black/60 backdrop-blur-md border-b border-white/10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex justify-between items-center gap-3">
        <Link href="/" aria-label="Home" className="shrink-0">
          <BrandMark size={40} preload />
        </Link>

        <nav className="hidden md:flex items-center gap-6 text-sm text-white/70">
          <a href="#plans" className="hover:text-white transition-colors">Plans</a>
          <a href="#how-it-works" className="hover:text-white transition-colors">How it works</a>
          <a href="#services" className="hover:text-white transition-colors">Done for you</a>
        </nav>

        <div className="flex items-center gap-2 sm:gap-3">
          <Link
            href={routes.clientLogin}
            onClick={handleClientClick}
            className="block px-3 py-1.5 sm:px-4 sm:py-2 border border-white/30 text-white/80 hover:text-white hover:border-white/60 rounded-lg text-[11px] sm:text-sm whitespace-nowrap font-medium transition-colors"
          >
            Client login
          </Link>
          <a
            href={routes.resellerLogin}
            onClick={handleResellerClick}
            className="block px-3 py-1.5 sm:px-4 sm:py-2 border border-white/30 text-white/80 hover:text-white hover:border-white/60 rounded-lg text-[11px] sm:text-sm whitespace-nowrap font-medium transition-colors"
          >
            Reseller login
          </a>
        </div>
      </div>
    </header>
  );
}
