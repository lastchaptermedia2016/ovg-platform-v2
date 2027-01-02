import type { CSSProperties } from "react";
import Link from "next/link";
import { Check, Globe, LayoutDashboard, Mail, MessageCircle, MessageSquareText, Mic, Sparkles, Wrench } from "lucide-react";
import { PLATFORM_BRAND, brandName, mailtoHref, whatsappHref } from "@/config/platform-brand";
import {
  CHECKOUT_CURRENCY,
  PLAN_USAGE_NOTE,
  WIDGET_PLANS,
  assistantsAndWebsitesLine,
  formatPlanCount,
  formatPlanPrice,
  lowestMonthlyPrice,
  type WidgetPlan,
} from "@/config/widget-plans";
import { HomeBackdrop } from "./HomeBackdrop";
import { HomeHeader } from "./HomeHeader";
import { BrandLockup, BrandLogo } from "./BrandMark";
import { withPlan } from "@/lib/selfserve/plan-param";

/**
 * The public homepage of the platform's own business. Every name, colour,
 * route and price comes from config/platform-brand.ts and config/widget-plans.ts.
 */
export function HomePage() {
  const { colors } = PLATFORM_BRAND;
  const brandVars = {
    "--lc-ink": colors.ink,
    "--lc-accent": colors.accent,
    "--lc-paper": colors.paper,
  } as CSSProperties;

  return (
    <div style={brandVars}>
      <HomeBackdrop>
        <HomeHeader />
        <main className="relative z-10 flex flex-col pt-20 text-[var(--lc-paper)]">
          <Hero />
          <HowItWorks />
          <Plans />
          <Services />
        </main>
        <HomeFooter />
      </HomeBackdrop>
    </div>
  );
}

function PrimaryButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center justify-center rounded-lg bg-[var(--lc-accent)] px-7 py-3 font-semibold text-[var(--lc-paper)] shadow-lg shadow-black/40 transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lc-paper)]"
    >
      {children}
    </Link>
  );
}

function SecondaryButton({
  href,
  children,
  external = false,
}: {
  href: string;
  children: React.ReactNode;
  /** Open in a new tab, for links that leave the site. */
  external?: boolean;
}) {
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className="inline-flex items-center justify-center rounded-lg border border-white/40 bg-black/30 px-7 py-3 font-semibold text-[var(--lc-paper)] backdrop-blur-sm transition hover:border-white/80"
    >
      {children}
    </a>
  );
}

function SectionHeading({ eyebrow, title, intro }: { eyebrow: string; title: string; intro?: string }) {
  return (
    <div className="mx-auto mb-10 max-w-2xl text-center">
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-[var(--lc-accent)]">{eyebrow}</p>
      <h2 className="text-3xl font-bold sm:text-4xl drop-shadow-lg">{title}</h2>
      {intro && <p className="mt-4 text-white/75">{intro}</p>}
    </div>
  );
}

function Hero() {
  const { routes, tagline } = PLATFORM_BRAND;
  const fromPrice = formatPlanPrice(lowestMonthlyPrice(CHECKOUT_CURRENCY), CHECKOUT_CURRENCY);

  return (
    <section className="flex min-h-[calc(100vh-5rem)] flex-col items-center justify-center px-4 py-16 text-center sm:px-8">
      <BrandLockup width={240} preload />
      <h1 className="mt-6 max-w-3xl text-4xl font-bold leading-tight drop-shadow-lg sm:text-5xl md:text-6xl">
        {tagline}
      </h1>
      <p className="mt-6 max-w-2xl text-base text-white/80 sm:text-lg">
        Put a voice and chat assistant on your website. It learns your business, talks to visitors in a natural
        voice, and hands the conversation to you when a person is needed.
      </p>
      <div className="mt-10 flex flex-col gap-3 sm:flex-row">
        <PrimaryButton href={routes.signUp}>Start free preview</PrimaryButton>
        <SecondaryButton href="#plans">See plans from {fromPrice} a month</SecondaryButton>
      </div>
      <p className="mt-4 text-sm text-white/60">Try your assistant in your own console before you choose a plan.</p>
    </section>
  );
}

const STEPS = [
  {
    icon: Sparkles,
    title: "Teach it your business",
    body: "Sign up, add what customers usually ask, and pick a voice and look that fit your brand.",
  },
  {
    icon: MessageSquareText,
    title: "Try it in your console",
    body: "Talk to your assistant and refine its answers in a private preview before anyone else sees it.",
  },
  {
    icon: Globe,
    title: "Go live on your site",
    body: "Choose a plan and add the widget to your website with a short snippet from your console.",
  },
] as const;

function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-24 px-4 py-20 sm:px-8">
      <SectionHeading eyebrow="How it works" title="Live on your website in three steps" />
      <ol className="mx-auto grid max-w-6xl gap-5 md:grid-cols-3">
        {STEPS.map((step, index) => {
          const Icon = step.icon;
          return (
            <li key={step.title} className="rounded-2xl border border-white/10 bg-black/55 p-6 backdrop-blur-md">
              <div className="mb-4 flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--lc-accent)] text-sm font-bold">
                  {index + 1}
                </span>
                <Icon className="h-5 w-5 text-white/70" aria-hidden />
              </div>
              <h3 className="mb-2 text-lg font-semibold">{step.title}</h3>
              <p className="text-sm text-white/70">{step.body}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function planLines(plan: WidgetPlan): string[] {
  const { allowances } = plan;
  return [
    `${formatPlanCount(allowances.conversations)} conversations a month`,
    `${formatPlanCount(allowances.voiceMinutes)} voice minutes a month`,
    assistantsAndWebsitesLine(allowances),
    ...plan.features,
  ];
}

function Plans() {
  const { routes } = PLATFORM_BRAND;
  const abroadFrom = formatPlanPrice(lowestMonthlyPrice("USD"), "USD");

  return (
    <section id="plans" className="scroll-mt-24 px-4 py-20 sm:px-8">
      <SectionHeading
        eyebrow="Plans"
        title="Pick the plan that fits your site"
        intro="Every plan includes voice and chat, your own console, and a free preview before you pay."
      />
      <div className="mx-auto grid max-w-6xl gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {WIDGET_PLANS.map((plan) => (
          <article
            key={plan.id}
            className="flex flex-col rounded-2xl border border-white/10 bg-black/60 p-6 backdrop-blur-md"
          >
            <h3 className="text-xl font-bold">{plan.name}</h3>
            <p className="mt-1 min-h-10 text-sm text-white/60">{plan.audience}</p>
            <p className="mt-5">
              <span className="text-4xl font-bold">
                {formatPlanPrice(plan.monthlyPriceMinor[CHECKOUT_CURRENCY], CHECKOUT_CURRENCY)}
              </span>
              <span className="text-white/60"> / month</span>
            </p>
            <ul className="mt-6 flex-1 space-y-2.5 text-sm text-white/80">
              {planLines(plan).map((line) => (
                <li key={line} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--lc-accent)]" aria-hidden />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <Link
              href={withPlan(routes.signUp, plan.id)}
              className="mt-8 inline-flex items-center justify-center rounded-lg border border-[var(--lc-accent)] px-4 py-2.5 text-sm font-semibold transition hover:bg-[var(--lc-accent)]"
            >
              Start free preview
            </Link>
          </article>
        ))}
      </div>
      <p className="mx-auto mt-8 max-w-2xl text-center text-sm text-white/80">{PLAN_USAGE_NOTE}</p>
      <p className="mx-auto mt-3 max-w-2xl text-center text-sm text-white/60">
        Outside South Africa? Plans start at {abroadFrom} a month. International checkout opens soon, and you can
        start your free preview today.
      </p>
    </section>
  );
}

const SERVICES = [
  {
    icon: LayoutDashboard,
    title: "Websites and online shops",
    body: "A fast, modern site built for your business, from a simple company site to a full trade or online store.",
  },
  {
    icon: Mic,
    title: "Custom AI assistants",
    body: "A voice assistant shaped around your products and customers, from answering questions to helping people shop.",
  },
  {
    icon: Wrench,
    title: "Ongoing care",
    body: "Monthly updates, fixes and improvements, so your site and assistant keep working while you run the business.",
  },
] as const;

function Services() {
  const { contact } = PLATFORM_BRAND;
  const enquiry = `Hi ${brandName()}, I'd like to talk about a website or AI assistant for my business.`;

  return (
    <section id="services" className="scroll-mt-24 px-4 py-20 sm:px-8">
      <SectionHeading
        eyebrow="Done for you"
        title="Rather have it built for you?"
        intro={`${brandName()} also designs and builds websites and AI assistants for businesses that want it handled end to end.`}
      />
      <div className="mx-auto grid max-w-6xl gap-5 md:grid-cols-3">
        {SERVICES.map((service) => {
          const Icon = service.icon;
          return (
            <div key={service.title} className="rounded-2xl border border-white/10 bg-black/55 p-6 backdrop-blur-md">
              <Icon className="mb-4 h-8 w-8 text-[var(--lc-accent)]" aria-hidden />
              <h3 className="mb-2 text-lg font-semibold">{service.title}</h3>
              <p className="text-sm text-white/70">{service.body}</p>
            </div>
          );
        })}
      </div>
      {(contact.email || contact.whatsapp) && (
        <div className="mt-10 flex flex-col items-center gap-4">
          <p className="text-white/75">Tell us what you need and we&apos;ll get back to you.</p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {contact.whatsapp && (
              <SecondaryButton href={whatsappHref(contact.whatsapp, enquiry)} external>
                <MessageCircle className="mr-2 h-5 w-5" aria-hidden />
                WhatsApp {contact.whatsapp.display}
              </SecondaryButton>
            )}
            {contact.email && (
              <SecondaryButton href={mailtoHref(contact.email, "Website or AI assistant enquiry")}>
                <Mail className="mr-2 h-5 w-5" aria-hidden />
                {contact.email}
              </SecondaryButton>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function HomeFooter() {
  const { routes, legal } = PLATFORM_BRAND;

  return (
    <footer className="relative z-10 border-t border-white/10 bg-black/70 px-4 py-8 backdrop-blur-md sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-sm text-white/60 sm:flex-row">
        <span className="inline-flex items-center gap-3">
          <BrandLogo size={28} />
          <span>
            © {new Date().getFullYear()} {brandName()}
          </span>
        </span>
        <nav className="flex flex-wrap justify-center gap-5">
          <Link href={routes.clientLogin} className="hover:text-white">Client login</Link>
          <Link href={routes.resellerLogin} className="hover:text-white">Reseller login</Link>
          {legal.terms && <Link href={legal.terms} className="hover:text-white">Terms</Link>}
          {legal.privacy && <Link href={legal.privacy} className="hover:text-white">Privacy</Link>}
        </nav>
      </div>
    </footer>
  );
}
