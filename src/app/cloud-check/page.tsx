import type { Metadata } from 'next';
import CloudCheck from './CloudCheck';

export const metadata: Metadata = { title: 'Облака · Omni Rider' };

export default function Page() {
  return <CloudCheck />;
}
