"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { notifySaved } from "@/lib/cross-window";
import { ensureTeamStakeholderAction, listTeamCandidatesAction } from "../actions";
import type { StakeholderOption, TeamCandidate } from "../repository/stakeholder-options";

interface Team {
  candidates: readonly TeamCandidate[];
  made: readonly StakeholderOption[];
}

const EMPTY: Team = { candidates: [], made: [] };

interface Store {
  team: Team;
  loading: boolean;
  listeners: Set<() => void>;
}

// Shared by the project's pickers, so a member picked in one is not offered again by another.
const stores = new Map<number, Store>();

function storeOf(projectId: number): Store {
  let store = stores.get(projectId);
  if (!store) {
    store = { team: EMPTY, loading: false, listeners: new Set() };
    stores.set(projectId, store);
  }
  return store;
}

function publish(store: Store, team: Team) {
  store.team = team;
  for (const listener of store.listeners) listener();
}

export function useTeamCandidates(projectId: number | undefined) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (projectId === undefined) return () => {};
      const store = storeOf(projectId);
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    [projectId],
  );
  const team = useSyncExternalStore(
    subscribe,
    () => (projectId === undefined ? EMPTY : storeOf(projectId).team),
    () => EMPTY,
  );

  useEffect(() => {
    if (projectId === undefined) return;
    return () => {
      if (storeOf(projectId).listeners.size === 0) stores.delete(projectId);
    };
  }, [projectId]);

  const load = useCallback(async () => {
    if (projectId === undefined) return;
    const store = storeOf(projectId);
    if (store.loading) return;
    store.loading = true;
    try {
      const result = await listTeamCandidatesAction({ projectId });
      if (result.ok) publish(store, { ...store.team, candidates: result.data });
    } catch {
      // The picker still offers the stakeholders it was given.
    } finally {
      store.loading = false;
    }
  }, [projectId]);

  const ensure = useCallback(
    async (personId: number): Promise<StakeholderOption | string | null> => {
      if (projectId === undefined) return null;
      try {
        const result = await ensureTeamStakeholderAction({ projectId, personId });
        if (!result.ok) return result.error.message;
        const store = storeOf(projectId);
        publish(store, {
          candidates: store.team.candidates.filter((c) => c.personId !== personId),
          made: [...store.team.made, result.data],
        });
        notifySaved();
        return result.data;
      } catch {
        return null;
      }
    },
    [projectId],
  );

  return useMemo(() => ({ ...team, load, ensure }), [team, load, ensure]);
}
