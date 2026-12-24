import PaymentReturn from '@/components/client/PaymentReturn';

/** Paystack sends the customer here after paying, with ?reference=… */
export default async function BillingReturnPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const pick = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';
  // Paystack adds both reference and trxref; they carry the same value.
  const reference = pick(params.reference) || pick(params.trxref);
  return <PaymentReturn reference={reference} />;
}
