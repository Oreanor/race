import type { Metadata } from 'next';
import MenuCheck from './MenuCheck';

export const metadata: Metadata = { title: 'Menu check' };

export default function Page() {
  return <MenuCheck />;
}
