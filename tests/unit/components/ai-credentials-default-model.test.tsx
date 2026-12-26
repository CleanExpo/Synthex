/**
 * SYN-1504 — after a key is saved, the form goes back to the Claude model it
 * opened with. It used to switch to openai/gpt-4o.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

import { AICredentialsManager } from '@/components/settings/ai-credentials-manager';

const realFetch = global.fetch;

afterEach(() => {
  global.fetch = realFetch;
});

async function openForm(): Promise<HTMLSelectElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Add Key' }));
  fireEvent.click(
    screen.getByRole('button', { name: /100\+ models|OpenRouter/ })
  );
  return screen.getByLabelText('Default model') as HTMLSelectElement;
}

it('preselects the same Claude model before and after a key is saved', async () => {
  const fetchMock = jest.fn(async () => ({
    ok: true,
    json: async () => ({ success: true, credentials: [] }),
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
  render(<AICredentialsManager />);

  const select = await openForm();
  expect(select.value).toBe('anthropic/claude-opus-4.6');

  fireEvent.change(select, { target: { value: 'openai/gpt-5.3-codex' } });
  fireEvent.change(screen.getByLabelText('API key'), {
    target: { value: 'not-a-real-key' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
  await waitFor(() =>
    expect(screen.queryByLabelText('Default model')).toBeNull()
  );

  expect((await openForm()).value).toBe('anthropic/claude-opus-4.6');
});
