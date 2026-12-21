import { generateMetadata } from '@/lib/seo/metadata';
import SupportClient from './SupportClient';

export const metadata = generateMetadata({
  title: 'Support',
  description:
    'Get help with Synthex. Read the common questions or send our team a message.',
  path: '/support',
  keywords: ['Synthex support', 'help center', 'FAQ', 'customer support'],
});

export default function SupportPage() {
  return <SupportClient />;
}
