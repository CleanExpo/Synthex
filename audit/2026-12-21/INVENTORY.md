# Inventory: Synthex (21/12/2026)

The full list of pages, routes, forms, roles and integrations is `docs/journeys/inventory.json` (main at
`962c5f8e7`): 211 pages, 777 API routes and 69 files with forms. It is not repeated here, and this branch adds no
page or route.

## Roles in this matrix

| Role     | Who                                           | Local status                                                                |
| -------- | --------------------------------------------- | --------------------------------------------------------------------------- |
| visitor  | not signed in                                 | runnable, except where a journey needs the database                         |
| reviewer | holds a testimonial link                      | outage runnable; the rest is blocked (no database)                          |
| operator | the Unite-Group person who runs the marketing | sign-in page runnable; signed in is blocked (no database, no test operator) |

## Forms and APIs under test

| Form                         | API                                                        | Goes to                           |
| ---------------------------- | ---------------------------------------------------------- | --------------------------------- |
| `/contact`, `/support`       | `/api/contact`                                             | email to the team                 |
| `/waitlist`                  | `/api/waitlist`                                            | database                          |
| `/opportunity-map`           | `/api/opportunity-map` and its handoff and feedback routes | database                          |
| `/intentscape`               | `/api/intentscape/public/expand` and the handoff route     | database, AI provider             |
| `/demo`                      | `/api/demo/caption`                                        | AI provider, or a labelled sample |
| `/testimonial/<token>`       | `/api/public/testimonials/<token>`                         | database                          |
| `/login`, `/forgot-password` | `/api/auth/unified-login`, `/api/auth/request-reset`       | database                          |

## Outside services

| Service                       | Local status                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Database                      | none: its address points at a port nothing listens on, so every journey that needs it is walked as an outage |
| Email                         | stand-in on this Mac that keeps messages in memory; nothing real is sent                                     |
| AI providers, social accounts | no keys; not reached                                                                                         |

## Not in this run

The signed-in dashboard, publishing to social accounts, the scheduled jobs, the webhooks and the other forms.
They have no passing cells here, so nothing in this report says they work.
