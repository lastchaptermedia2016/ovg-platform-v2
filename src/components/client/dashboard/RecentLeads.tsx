import Link from 'next/link';
import type { RecentLead } from '@/lib/client/dashboard-summary';
import { RelativeTime } from '@/components/client/dashboard/RelativeTime';

const STATUS: Record<string, { label: string; className: string }> = {
  LEAD: { label: 'New', className: 'bg-cyan-400/10 text-cyan-300 border-cyan-400/20' },
  CONTACTED: { label: 'Contacted', className: 'bg-emerald-400/10 text-emerald-300 border-emerald-400/20' },
  ARCHIVED: { label: 'Archived', className: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20' },
};

/** The newest leads visitors left, with a link to the full list on Appointments. */
export default function RecentLeads({ leads }: { leads: RecentLead[] }) {
  return (
    <section className="lc-panel rounded-2xl p-5 md:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-lc-display text-base font-semibold text-zinc-100">Recent leads</h2>
        <Link href="/client/dashboard/appointments" className="text-xs font-semibold text-zinc-300 transition hover:text-white">
          See all
        </Link>
      </div>
      {leads.length === 0 ? (
        <p className="mt-3 text-xs leading-relaxed text-zinc-400">
          When a visitor leaves their name and number, they show here so you can call them back.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-white/10">
          {leads.map((lead) => {
            const status = STATUS[lead.status] ?? STATUS.LEAD;
            return (
              <li key={lead.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-zinc-100">{lead.name ?? 'Visitor'}</p>
                  {lead.intent && <p className="truncate text-xs text-zinc-400">{lead.intent}</p>}
                </div>
                <span className="shrink-0 text-[11px] text-zinc-500">
                  <RelativeTime at={lead.createdAt} />
                </span>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${status.className}`}>
                  {status.label}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
