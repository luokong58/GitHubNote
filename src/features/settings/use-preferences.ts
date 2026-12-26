import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { backend } from '@/services/backend';
import { userFacingError } from '@/services/errors';
import type { UserPreferences } from '@/types';
import { toast } from '@/components/ui/toast';

/**
 * The single source for persisted preferences. Components patch individual
 * fields and every reader updates together through the shared query cache.
 */
export function usePreferences() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['preferences'], queryFn: () => backend.getPreferences(), staleTime: Infinity });

  const update = useMutation({
    mutationKey: ['preferences', 'update'],
    // Merge each patch after the previous write, including changes from other components.
    scope: { id: 'preferences' },
    mutationFn: async (patch: Partial<UserPreferences>) => {
      const current = queryClient.getQueryData<UserPreferences>(['preferences']) ?? (await backend.getPreferences());
      const next = { ...current, ...patch };
      await backend.updatePreferences(next);
      return next;
    },
    onSuccess: (next) => queryClient.setQueryData(['preferences'], next),
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  /** Persists the given fields and refreshes every reader. Never throws; failures become a toast. */
  function patch(changes: Partial<UserPreferences>): Promise<UserPreferences | undefined> {
    return update.mutateAsync(changes).catch(() => undefined);
  }

  return {
    preferences: query.data,
    isLoading: query.isLoading,
    error: query.error,
    patch,
    saving: update.isPending,
  };
}
