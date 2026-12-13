import type { Metadata } from 'next';
import DragonCheck from './DragonCheck';

export const metadata: Metadata = { title: 'Dragon check' };

export default function Page() {
  return <DragonCheck />;
}
