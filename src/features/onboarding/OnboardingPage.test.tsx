import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnboardingPage } from './OnboardingPage';
import { INTEREST_TAGS, MAX_INTERESTS } from '@/features/settings/interests';
import { readWebState, renderWithProviders } from '@/test/render';

describe('first launch', () => {
  it('allows skipping every setting without login or AI setup', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OnboardingPage />);
    expect(screen.getByText('No account required')).toBeInTheDocument();
    expect(screen.getByText('AI is always optional')).toBeInTheDocument();
    expect(screen.getByText(/uses these interests to search GitHub/)).toBeVisible();
    expect(screen.queryByText(/sign in|log in|api key/i)).toBeNull();

    await user.click(screen.getByRole('button', { name: /skip for now/i }));
    await waitFor(() => expect(readWebState().preferences.onboardingComplete).toBe(true));
    expect(readWebState().preferences.interests).toEqual([]);
  });

  it('saves selected interests without forcing sign-in', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OnboardingPage />);
    const python = screen.getByRole('button', { name: 'Python' });
    expect(python).toHaveAttribute('aria-pressed', 'false');
    await user.click(python);
    expect(python).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Rust' }));
    await user.click(screen.getByRole('button', { name: /start exploring/i }));
    await waitFor(() => expect(readWebState().preferences.onboardingComplete).toBe(true));
    expect(readWebState().preferences.interests).toEqual(['python', 'rust']);
  });

  it('caps the selection at the configured maximum and lets tags be deselected', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OnboardingPage />);
    for (const tag of INTEREST_TAGS) await user.click(screen.getByRole('button', { name: tag.label }));
    expect(screen.getByText(`${MAX_INTERESTS} / ${MAX_INTERESTS} selected`)).toBeInTheDocument();
    const selected = () => screen.getAllByRole('button', { pressed: true });
    expect(selected()).toHaveLength(MAX_INTERESTS);

    await user.click(screen.getByRole('button', { name: 'Python' }));
    expect(screen.getByText(`${MAX_INTERESTS - 1} / ${MAX_INTERESTS} selected`)).toBeInTheDocument();
    // Room freed by deselecting can be taken by a tag that was previously refused.
    await user.click(screen.getByRole('button', { name: INTEREST_TAGS[INTEREST_TAGS.length - 1].label }));
    expect(selected()).toHaveLength(MAX_INTERESTS);
  });
});
