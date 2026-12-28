/**
 * Public chrome links — header and footer only.
 *
 * Header is the visitor job list: get the map, understand the product,
 * check the gates, talk to the team. Footer carries the rest.
 * Footer links are how search engines find a page: one listed only in the
 * sitemap tends to stay "Discovered - currently not indexed".
 * Intentionally omitted: Dashboard, blog (until it has posts), careers.
 */

export const headerNavLinks = [
  { href: '/opportunity-map', label: 'Free map' },
  { href: '/features', label: 'Product' },
  { href: '/security', label: 'Security' },
  { href: '/contact', label: 'Contact' },
] as const;

export const accountLink = { href: '/login', label: 'Log in' } as const;

export const footerLinkColumns = [
  {
    title: 'Product',
    links: [
      { href: '/opportunity-map', label: 'Free map' },
      { href: '/features', label: 'Product' },
      { href: '/features/ai-content', label: 'AI content' },
      { href: '/features/platforms', label: 'Platforms' },
      { href: '/security', label: 'Security' },
      { href: '/docs', label: 'Documentation' },
    ],
  },
  {
    title: 'Services',
    links: [
      {
        href: '/add-ons/mcp-app-development',
        label: 'MCP app development',
      },
      { href: '/agencies', label: 'For agencies' },
    ],
  },
  {
    title: 'Company',
    links: [
      { href: '/about', label: 'About Synthex' },
      { href: '/contact', label: 'Contact' },
      { href: '/login', label: 'Log in' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: '/privacy', label: 'Privacy' },
      { href: '/terms', label: 'Terms' },
    ],
  },
] as const;
