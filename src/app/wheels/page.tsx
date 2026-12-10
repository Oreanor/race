import type { Metadata } from 'next';
import WheelEditor from './WheelEditor';

export const metadata: Metadata = { title: 'Разбор колёс — Omni Rider' };

export default function Page() {
  return <WheelEditor />;
}
