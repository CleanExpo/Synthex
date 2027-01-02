/** What the goals page says when the AI gave no usable plan (SYN-1458). */

import { fireEvent, render, screen } from '@testing-library/react';
import GoalsPage from '@/app/(onboarding)/onboarding/goals/page';
import { settle } from '../../helpers/settle';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

const MESSAGE = 'Could not generate your plan right now. Please try again.';
const ANSWERS = {
  businessType: 'service',
  primaryGoal: 'leads',
  targetAudience: 'local',
  contentVolume: 'moderate',
  budgetTier: 'starter',
  biggestChallenge: 'time',
};

it('shows the error, claims nothing was saved, and can be tried again', async () => {
  window.sessionStorage.clear();
  window.sessionStorage.setItem(
    'synthex_onboarding_goals',
    JSON.stringify({ answers: ANSWERS })
  );
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    json: async () => ({ error: MESSAGE }),
  }) as unknown as typeof fetch;

  render(<GoalsPage />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Generate My Plan' }));
  await settle();

  expect(screen.getByText(MESSAGE)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/saved/i);
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Generate My Plan' })
      .disabled
  ).toBe(false);
  expect(
    JSON.parse(window.sessionStorage.getItem('synthex_onboarding_goals')!)
  ).toEqual({ answers: ANSWERS });
});
