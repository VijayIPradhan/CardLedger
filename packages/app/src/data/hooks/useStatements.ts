import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../apiClient.js';
import { DASHBOARD_KEY } from './useDashboard.js';
import type { Transaction } from '@cardledger/shared';

export function useUploadStatement() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ cardId, file }: { cardId: string; file: File }) => {
      const formData = new FormData();
      formData.append('file', file);

      const { data } = await api.post<{ transactions: Partial<Transaction>[] }>(
        '/statements/upload',
        formData,
        {
          params: { card_id: cardId },
        },
      );
      return data.transactions;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['cards'] });
      queryClient.invalidateQueries({ queryKey: DASHBOARD_KEY });
    },
  });
}
