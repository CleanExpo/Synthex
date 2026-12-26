/** "Prompt updated" is shown only when the server says the prompt was saved. */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

const mockAnalysis = {
  analysis: {
    totalExecutions: 1,
    overallAvgConfidence: 0.4,
    lowPerformingCount: 1,
    analysedAt: '2026-12-26T00:00:00Z',
    patterns: [
      {
        stepIndex: 2,
        stepName: 'Caption',
        stepType: 'ai',
        promptTemplateHash: 'abc12345',
        avgConfidenceScore: 0.4,
        minConfidenceScore: 0.4,
        maxConfidenceScore: 0.4,
        sampleCount: 1,
        isLowPerforming: true,
        improvementSuggestion: 'Better words',
      },
    ],
  },
};
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({ data: mockAnalysis, isLoading: false, error: undefined }),
}));

import { IntelligencePanel } from '@/components/workflows/IntelligencePanel';

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

const press = (status: number, body: unknown) => {
  const sent = jest.fn(async () => ({
    ok: status < 400,
    status,
    json: async () => body,
  }));
  global.fetch = sent as unknown as typeof fetch;
  render(<IntelligencePanel templateId="t" />);
  fireEvent.click(screen.getByText('View suggested improvement'));
  fireEvent.click(screen.getByText('Apply Improvement'));
  return sent;
};

it('sends which prompt the improvement was written for, then says it is saved', async () => {
  const sent = press(200, { success: true });
  expect(await screen.findByText('Prompt updated')).toBeInTheDocument();
  const [[, init]] = sent.mock.calls as unknown as [[string, { body: string }]];
  expect(JSON.parse(init.body)).toEqual({
    templateId: 't',
    stepIndex: 2,
    newPrompt: 'Better words',
    basedOn: 'abc12345',
  });
});

it.each([
  [409, { error: 'This workflow has changed.' }, 'This workflow has changed.'],
  [500, {}, 'The prompt was not updated. Please try again.'],
])('on a %i it says why, and never "updated"', async (status, body, words) => {
  press(status, body);
  expect(await screen.findByRole('alert')).toHaveTextContent(words);
  expect(screen.queryByText('Prompt updated')).toBeNull();
});
