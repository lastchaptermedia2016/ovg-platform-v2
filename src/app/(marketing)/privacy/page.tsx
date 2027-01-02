import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import { legalDocument } from '@/config/legal';
import { brandName } from '@/config/platform-brand';

export const metadata: Metadata = {
  title: `Privacy policy | ${brandName()}`,
  description: `How ${brandName()} handles personal information under POPIA.`,
};

export default function PrivacyPage() {
  return <LegalPage document={legalDocument('privacy')} />;
}
