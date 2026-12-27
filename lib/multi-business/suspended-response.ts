/** The one answer a route gives when the user's business has been offboarded. */

import { NextResponse } from 'next/server';

export function suspendedBusinessResponse(): NextResponse {
  return NextResponse.json(
    {
      error: 'Business unavailable',
      message:
        'This business is suspended or closed, so nothing was generated. Switch to another business or contact an administrator.',
    },
    { status: 403 }
  );
}
