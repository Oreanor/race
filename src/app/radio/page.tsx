import type { Metadata } from 'next';
import RadioLab from './RadioLab';

export const metadata: Metadata = { title: 'Police Radio · Omni Rider' };

export default function Page() {
  return <RadioLab />;
}
