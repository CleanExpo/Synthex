import type { Metadata } from 'next';
import {
  PageAmbient,
  PublicPageFaq,
  PublicPageSection,
} from '@/components/landing/premium';
import { SiteShell } from '@/components/landing/public-v2';
import { OpportunityMapExperience } from '@/components/opportunity-map/OpportunityMapExperience';
import { generateMetadata as buildPageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPageMetadata({
  title: 'Free Marketing Audit: Your Opportunity Map',
  description:
    'Paste your website for a free marketing audit. Get three ranked growth directions, the evidence behind each and the gaps still unknown. No login.',
  path: '/opportunity-map',
  keywords: [
    'free marketing audit',
    'website marketing audit',
    'marketing opportunity map',
  ],
});

// Mirrors buildCandidates() in lib/opportunity-map/index.ts: one entry per
// direction the scan can score. Change both together.
const checks = [
  {
    title: 'Search demand',
    looksAt:
      'The on-page search foundation of your main page, including its heading.',
    suggests:
      'Build one group of pages around your strongest customer problem, each leading to a service.',
  },
  {
    title: 'Offer clarity',
    looksAt: 'Whether the page makes clear what you offer and who it is for.',
    suggests:
      'Make one promise to one audience, back it with proof and give a single next step.',
  },
  {
    title: 'Depth of expertise',
    looksAt: 'How much your main page explains, and which topics it covers.',
    suggests:
      'Answer real customer questions from your own experience, then reuse those answers on your channels.',
  },
  {
    title: 'Channel focus',
    looksAt:
      'The social channels you list, plus any the scan finds on your website.',
    suggests:
      'Pick one main channel and keep a steady rhythm before adding another.',
  },
  {
    title: 'Site experience',
    looksAt: 'Page speed on mobile and desktop, when a test is available.',
    suggests:
      'Fix the speed and structure problems that cost visitors before sending more traffic.',
  },
];

const faqs = [
  {
    question: 'What does the free marketing audit check?',
    answer:
      'It checks search demand, offer clarity, depth of expertise, channel focus and site experience. Each one gets a score, and your map shows the three highest-scoring directions.',
  },
  {
    question: 'What do I need to start?',
    answer:
      'Only a public website address. Social links and a few lines about what you want will add context the scan cannot see for itself.',
  },
  {
    question: 'What can the audit not tell me?',
    answer:
      'It reads public pages, so it does not see your sales, ad accounts or analytics. It also does not measure how many people search for a topic. Those stay marked as assumptions to test.',
  },
  {
    question: 'Will someone contact me?',
    answer:
      'Only if you ask. The map works without contact details. If you add them and tick the consent box, the Unite-Group team receives your map and can reply.',
  },
];

const faqSchema = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqs.map(({ question, answer }) => ({
    '@type': 'Question',
    name: question,
    acceptedAnswer: { '@type': 'Answer', text: answer },
  })),
};

export default function OpportunityMapPage() {
  return (
    <SiteShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      <PageAmbient />
      <div className="relative">
        <OpportunityMapExperience />

        <PublicPageSection
          className="bg-sx-bg-primary"
          gradientVariant="mid"
          eyebrow="How it works"
          title="What the free marketing audit looks at"
          description="The scan scores five areas of your marketing. Your map shows the three with the most room to improve, in order."
        >
          <ol className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
            {checks.map(check => (
              <li
                key={check.title}
                className="grid gap-3 py-7 md:grid-cols-[14rem_1fr_1fr] md:gap-8"
              >
                <h3 className="text-lg font-semibold text-sx-text-primary">
                  {check.title}
                </h3>
                <p className="text-sm leading-7 text-sx-text-secondary">
                  <span className="block font-medium text-sx-text-primary">
                    What it reads
                  </span>
                  {check.looksAt}
                </p>
                <p className="text-sm leading-7 text-sx-text-secondary">
                  <span className="block font-medium text-sx-text-primary">
                    What it may suggest
                  </span>
                  {check.suggests}
                </p>
              </li>
            ))}
          </ol>
        </PublicPageSection>

        <PublicPageFaq title="Before you start" items={faqs} />
      </div>
    </SiteShell>
  );
}
