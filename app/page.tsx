import type { Metadata } from 'next';
import { SiteShell } from '@/components/landing/public-v2';
import {
  AudienceLanes,
  EnterpriseFeatures,
  FeatureBento,
  FinalCta,
  HeroSection,
  LandingFaq,
  PageAmbient,
  OperatorProblem,
  ProductWalkthrough,
  SecurityConfidence,
  SocialProof,
  TrustStrip,
  WorkflowTimeline,
} from '@/components/landing/premium';
import { HomeStructuredData } from '@/components/seo/StructuredData';
import { RouteIdentity } from '@/components/system/RouteIdentity';
import { generateMetadata as buildPageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPageMetadata({
  title: 'Marketing Planning With Human Approval',
  description:
    'Synthex plans marketing from evidence and holds every post, claim and dollar of spend for a named reviewer. Start with a free map of your next three moves.',
  path: '/',
  keywords: [
    'marketing approval workflow',
    'evidence-backed campaign planning',
    'marketing approval software',
    'AI marketing operating system',
    'campaign planning software',
  ],
});

export default function SynthexHomePage() {
  return (
    <>
      <RouteIdentity route="/" />
      <HomeStructuredData />
      <SiteShell>
        <PageAmbient />
        <div className="relative">
          <HeroSection />
          <TrustStrip />
          <OperatorProblem />
          <AudienceLanes />
          <WorkflowTimeline />
          <FeatureBento />
          <ProductWalkthrough />
          <EnterpriseFeatures />
          <SocialProof />
          <SecurityConfidence />
          <LandingFaq />
          <FinalCta />
        </div>
      </SiteShell>
    </>
  );
}
