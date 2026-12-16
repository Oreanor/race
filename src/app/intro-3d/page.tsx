'use client';
import dynamic from 'next/dynamic';

const IntroReplay = dynamic(async () => {
  if (process.env.NODE_ENV === 'development' && window.location.hostname === 'localhost'
    && window.location.hash.startsWith('#capture')) {
    return (await import('../../../scripts/intro/Capture')).default;
  }
  return (await import('@/components/IntroMovie')).IntroReplay;
}, { ssr: false });

export default function IntroPage() {
  return <IntroReplay />;
}
