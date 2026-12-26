import type { DashboardSummary, UsageFigure } from '@/lib/client/dashboard-summary';

function count(value: number): string {
  return value.toLocaleString('en-ZA');
}

function usageNote(figure: UsageFigure, unit: string): string {
  if (figure.included === null) return `${unit} this month. Your plan has no cap.`;
  return `of ${count(figure.included)} ${unit} this month.`;
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="lc-panel rounded-2xl p-4 md:p-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">{label}</p>
      <p className="mt-2 font-lc-display text-3xl font-semibold tabular-nums text-white">{value}</p>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">{note}</p>
    </div>
  );
}

/** The four figures across the top of the dashboard, from the server's summary. */
export default function KpiRow({ summary }: { summary: DashboardSummary }) {
  const { conversations, voiceMinutes, leads } = summary;
  const voiceLeft = voiceMinutes.remaining;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <Tile label="Conversations" value={count(conversations.used)} note={usageNote(conversations, 'conversations')} />
      <Tile
        label="New leads"
        value={count(leads.thisPeriod)}
        note="Names and numbers visitors left this month."
      />
      <Tile
        label="Waiting for a call-back"
        value={count(leads.waiting)}
        note={leads.waiting === 1 ? 'Lead not marked contacted yet.' : 'Leads not marked contacted yet.'}
      />
      {voiceLeft === null ? (
        <Tile label="Voice minutes" value={count(voiceMinutes.used)} note="Used this month. Your plan has no cap." />
      ) : (
        <Tile label="Voice minutes left" value={count(voiceLeft)} note={usageNote(voiceMinutes, 'minutes')} />
      )}
    </div>
  );
}
