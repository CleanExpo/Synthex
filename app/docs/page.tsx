import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Code,
  FileText,
  Globe,
  HelpCircle,
  Settings,
  Shield,
} from '@/components/icons';
import {
  PublicPageFrame,
  PublicPageHero,
  PublicPageSection,
} from '@/components/landing/premium';
import { PublicPageCard } from '@/components/landing/premium/public-page-card';
import { SiteShell } from '@/components/landing/public-v2';
import { generateMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = generateMetadata({
  title: 'Documentation',
  description:
    'Where to read how Synthex works: the free Opportunity Map, the campaign workflow, supported platforms, security and the API reference.',
  path: '/docs',
});

// Every card links a page that exists. Add a card only with its page.
const guides = [
  {
    href: '/opportunity-map',
    icon: FileText,
    title: 'Free Opportunity Map',
    copy: 'What the scan reads, how directions are ranked and what it cannot know.',
  },
  {
    href: '/features',
    icon: Settings,
    title: 'Campaign workflow',
    copy: 'How work moves from an idea to research, assets, approval and learning.',
  },
  {
    href: '/features/platforms',
    icon: Globe,
    title: 'Platforms',
    copy: 'The social platforms Synthex works with.',
  },
  {
    href: '/security',
    icon: Shield,
    title: 'Security and privacy',
    copy: 'How data is stored, exported and deleted.',
  },
  {
    href: '/api-reference',
    icon: Code,
    title: 'API reference',
    copy: 'Technical reference for the Synthex API.',
  },
  {
    href: '/support',
    icon: HelpCircle,
    title: 'Support',
    copy: 'Common questions, and how to send the team a message.',
  },
];

export default function DocsPage() {
  return (
    <SiteShell>
      <PublicPageFrame>
        <PublicPageHero
          eyebrow="Documentation"
          title="How Synthex works"
          description="Start with the page that matches your question."
        />

        <PublicPageSection className="bg-sx-bg-primary" gradientVariant="mid">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {guides.map(guide => (
              <Link key={guide.href} href={guide.href} className="group block">
                <PublicPageCard
                  icon={guide.icon}
                  title={guide.title}
                  copy={guide.copy}
                  className="transition-colors group-hover:border-sx-accent/40"
                />
              </Link>
            ))}
          </div>
        </PublicPageSection>
      </PublicPageFrame>
    </SiteShell>
  );
}
