import type { Metadata } from 'next';
import WheelViewer from './WheelViewer';

export const metadata: Metadata = { title: 'Разбор колёс — Omni Rider' };

export default function Page() {
  return <WheelViewer />;
}
