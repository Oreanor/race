import type { Metadata } from 'next';
import VoiceLab from './VoiceLab';

export const metadata: Metadata = { title: 'Voice Lab · Omni Rider' };

export default function Page() {
  return <VoiceLab />;
}
