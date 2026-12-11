import type { Metadata } from 'next';
import LandmarkViewer from './LandmarkViewer';

export const metadata: Metadata = { title: 'Достопримечательности — Omni Rider' };

export default function Page() {
  return <LandmarkViewer />;
}
