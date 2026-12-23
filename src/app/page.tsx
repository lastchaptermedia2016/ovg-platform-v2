import type { Metadata } from "next";
import { PLATFORM_BRAND, brandName } from "@/config/platform-brand";
import { HomePage } from "@/components/marketing/home/HomePage";

export const metadata: Metadata = {
  title: `${brandName()} | AI voice assistant for your website`,
  description: PLATFORM_BRAND.description,
  icons: { icon: PLATFORM_BRAND.logo.src },
  openGraph: {
    title: brandName(),
    description: PLATFORM_BRAND.description,
    images: [{ url: PLATFORM_BRAND.logo.src, width: PLATFORM_BRAND.logo.width, height: PLATFORM_BRAND.logo.height }],
  },
};

export default function Home() {
  return <HomePage />;
}
