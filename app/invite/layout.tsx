import type { Metadata } from 'next';

// Invitation links are private, so search engines must not list them.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function InviteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
