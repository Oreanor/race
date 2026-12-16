import type { Metadata } from 'next';
import WalkLab from './WalkLab';

export const metadata: Metadata = { title: 'Походка меха · Omni Rider' };

export default function Page() {
  return <WalkLab />;
}
