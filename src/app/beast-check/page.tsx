import type { Metadata } from 'next';
import BeastCheck from './BeastCheck';

export const metadata: Metadata = { title: 'Beast check' };

export default function Page() {
  return <BeastCheck />;
}
