import { expect, test, vi } from "vitest";
import { laserSwitch } from "../laser-switch";

test("starts off, tells whoever is listening, and stays on when they leave", () => {
  const changed = vi.fn();
  expect(laserSwitch.isOn()).toBe(false);

  const leave = laserSwitch.subscribe(changed);
  laserSwitch.toggle();
  expect(laserSwitch.isOn()).toBe(true);
  expect(changed).toHaveBeenCalledTimes(1);

  leave();
  expect(laserSwitch.isOn()).toBe(true);
  laserSwitch.toggle();
  expect(laserSwitch.isOn()).toBe(false);
  expect(changed).toHaveBeenCalledTimes(1);
});
