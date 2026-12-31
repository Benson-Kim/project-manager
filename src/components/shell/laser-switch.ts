let on = false;
const listeners = new Set<() => void>();

/** Whether the laser is on in this window. Print pages have no header, so it outlives any one. */
export const laserSwitch = {
  isOn: () => on,
  toggle: () => {
    on = !on;
    for (const changed of listeners) changed();
  },
  subscribe: (changed: () => void) => {
    listeners.add(changed);
    return () => void listeners.delete(changed);
  },
};
