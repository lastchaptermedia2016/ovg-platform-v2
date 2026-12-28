import type { Metadata } from "next";
import { PLATFORM_BRAND, brandName } from "@/config/platform-brand";
import { HomePage } from "@/components/marketing/home/HomePage";
import { platformIcons, platformOpenGraph } from "@/lib/branding/platform-metadata";

export const metadata: Metadata = {
  title: `${brandName()} | AI voice assistant for your website`,
  description: PLATFORM_BRAND.description,
  icons: platformIcons(),
  openGraph: platformOpenGraph(),
};

export default function Home() {
  return <HomePage />;
}
