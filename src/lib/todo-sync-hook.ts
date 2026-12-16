/**
 * Lightweight post-commit hook so todo-items mutations can trigger optional
 * calendar sync without coupling the todo-items module directly to calendar-sync.
 */
export type TodoSavedHook = (userId: number) => Promise<void>;

const HOOK_KEY = Symbol.for("modulus.todoSavedHook");

type HookRegistry = { [HOOK_KEY]?: TodoSavedHook };

export function registerTodoSavedHook(hook: TodoSavedHook): void {
  (globalThis as HookRegistry)[HOOK_KEY] = hook;
}

export async function notifyTodoSaved(userId: number): Promise<void> {
  const hook = (globalThis as HookRegistry)[HOOK_KEY];
  if (hook) await hook(userId);
}
