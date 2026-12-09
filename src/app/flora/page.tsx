import type { Metadata } from 'next';
import FloraViewer from './FloraViewer';

export const metadata: Metadata = { title: 'Деревья — Omni Rider' };

export default function Page() {
  return <FloraViewer />;
}
