// The console-wide settings that live on the server (open-in-terminal spec D10): the terminal app, the default resume command and
// the launcher of Custom. A save answers with the new setting, which replaces the cached one. Opening the session of a run in a
// terminal, which uses these settings, is here too.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TerminalSettingsBody } from '../../shared/contracts/settings';
import { useApi } from './provider';
import { qk } from './query-keys';

export function useTerminalSettings() {
  const api = useApi();
  return useQuery({ queryKey: qk.terminalSettings(), queryFn: () => api.terminalSettings() });
}

export function useSaveTerminalSettings() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TerminalSettingsBody) => api.saveTerminalSettings(body),
    onSuccess: (saved) => client.setQueryData(qk.terminalSettings(), saved),
  });
}

export function useOpenTerminal() {
  const api = useApi();
  return useMutation({ mutationFn: (runId: string) => api.openTerminal(runId) });
}
