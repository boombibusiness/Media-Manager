import type { V1MigrationPayload } from '../../shared/types';

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function collectV1LocalStorageSnapshot(): V1MigrationPayload {
  const projectOrders: Record<string, string[]> = {};
  const folderOrders: Record<string, string[]> = {};
  const projectNotes: V1MigrationPayload['projectNotes'] = {};

  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key) continue;

      if (key.startsWith('order_proj_')) {
        const wsPath = key.slice('order_proj_'.length);
        const parsed = safeParse<string[]>(window.localStorage.getItem(key));
        if (parsed && Array.isArray(parsed)) projectOrders[wsPath] = parsed;
      } else if (key.startsWith('order_')) {
        const projPath = key.slice('order_'.length);
        const parsed = safeParse<string[]>(window.localStorage.getItem(key));
        if (parsed && Array.isArray(parsed)) folderOrders[projPath] = parsed;
      } else if (key.startsWith('notes_')) {
        const projPath = key.slice('notes_'.length);
        const parsed = safeParse<NonNullable<V1MigrationPayload['projectNotes']>[string]>(
          window.localStorage.getItem(key)
        );
        if (parsed) projectNotes[projPath] = parsed;
      }
    }
  } catch {
    // ignore storage access errors
  }

  return {
    settings: safeParse(window.localStorage.getItem('md_settings')),
    filters: safeParse(window.localStorage.getItem('md_filters')),
    workspace: window.localStorage.getItem('md_workspace'),
    favorites: safeParse(window.localStorage.getItem('md_favorites')),
    hotlinks: safeParse(window.localStorage.getItem('md_hotlinks')),
    logSlots: safeParse(window.localStorage.getItem('md_log_slots')),
    logsData: safeParse(window.localStorage.getItem('md_logs_data')),
    projectOrders,
    folderOrders,
    projectNotes,
  };
}
