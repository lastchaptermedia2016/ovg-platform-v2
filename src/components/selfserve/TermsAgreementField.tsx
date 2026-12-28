/** The box a new customer ticks to agree to the terms of service and privacy policy. */
export default function TermsAgreementField({
  id,
  checked,
  onChange,
  brandName,
  termsHref,
  privacyHref,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  brandName: string;
  termsHref: string | null;
  privacyHref: string | null;
}) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm text-lc-text">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-lc-line accent-lc-accent"
      />
      <span>
        I agree to the {brandName} <LegalLink href={termsHref}>terms of service</LegalLink> and{' '}
        <LegalLink href={privacyHref}>privacy policy</LegalLink>.
      </span>
    </label>
  );
}

/** The error shown when the box is left unticked. */
export function termsNotAgreedMessage(brandName: string): string {
  return `Tick the box to agree to the ${brandName} terms before you continue.`;
}

function LegalLink({ href, children }: { href: string | null; children: string }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-lc-accent-text underline">
      {children}
    </a>
  );
}
