import type { Metadata } from 'next';

// Credential intake links are private, so search engines must not list them.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function CredentialIntakeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
