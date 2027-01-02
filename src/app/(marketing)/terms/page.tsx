import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import { legalDocument } from '@/config/legal';
import { brandName } from '@/config/platform-brand';

export const metadata: Metadata = {
  title: `Terms of service | ${brandName()}`,
  description: `The terms of service for ${brandName()}'s website assistant.`,
};

export default function TermsPage() {
  return <LegalPage document={legalDocument('terms')} />;
}
