import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AiPanel } from './AiPanel';
import { backend } from '@/services/backend';
import { installGitHubMock } from '@/test/github-mock';
import { renderWithProviders } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

const readme = '# Project\n\nA mocked README body.';

describe('AI Mock workflow', () => {
  it('requires explicit confirmation and renders a structured analysis without sending anything', async () => {
    const user = userEvent.setup();
    installGitHubMock({ readme });
    const analyze = vi.spyOn(backend, 'analyzeRepository');
    renderWithProviders(<AiPanel repository={repositoryFixture()} />);

    const generate = await screen.findByRole('button', { name: /generate analysis/i });
    expect(generate).toBeDisabled();
    expect(analyze).not.toHaveBeenCalled();

    await user.click(screen.getByRole('checkbox', { name: /i reviewed this and want to run the analysis/i }));
    expect(generate).toBeEnabled();
    expect(analyze).not.toHaveBeenCalled();

    await user.click(generate);
    expect(await screen.findByText('Executive summary')).toBeInTheDocument();
    for (const heading of ['Project purpose', 'Learning difficulty', 'Core features', 'Technology stack', 'Installation overview', 'Who is it for?', 'Risks & limitations']) {
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    }
    expect(screen.getByTestId('analysis-result')).toHaveTextContent('GitHubNote never executes commands suggested by a model.');
    expect(screen.getByText(/GitHubNote never executes README or AI output/)).toBeInTheDocument();
    expect(within(screen.getByTestId('analysis-result')).getByText(/^Mock Provider · mock-project-analyst/)).toBeInTheDocument();

    // The public README was fetched from the official API and is the only project content sent.
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze.mock.calls[0][1]).toBe(readme);
    expect(analyze.mock.calls[0][2]).toBe('mock');
    expect(screen.getByText(/Nothing is sent over the network/)).toBeInTheDocument();
  });

  it('shows a real provider as unavailable until a key is configured', async () => {
    installGitHubMock({ readme });
    renderWithProviders(<AiPanel repository={repositoryFixture()} />);
    const provider = (await screen.findByLabelText(/AI provider/)) as HTMLSelectElement;
    await waitFor(() => expect(provider.options.length).toBeGreaterThan(0));
    expect([...provider.options].map((option) => option.textContent)).toEqual(['Mock Provider · mock-project-analyst']);
    await screen.findByRole('button', { name: /generate analysis/i });
    expect(screen.queryByText('Executive summary')).toBeNull();
  });

  it('surfaces provider failures instead of pretending a result was produced', async () => {
    const user = userEvent.setup();
    installGitHubMock({ readme });
    vi.spyOn(backend, 'analyzeRepository').mockRejectedValue(new Error('Provider unavailable (503)'));
    renderWithProviders(<AiPanel repository={repositoryFixture()} />);
    const generate = await screen.findByRole('button', { name: /generate analysis/i });
    await user.click(screen.getByRole('checkbox', { name: /i reviewed this/i }));
    await user.click(generate);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The analysis could not be generated');
    expect(alert).toHaveTextContent('Provider unavailable (503)');
    expect(screen.queryByTestId('analysis-result')).toBeNull();
  });
});
