import { describe, expect, it } from "vitest";
import { SoundManager } from "../src/audio/soundManager";
import type { StorageLike } from "../src/engine/storage";

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe("SoundManager", () => {
  it("defaults to muted, persists toggle, and gracefully no-ops without Web Audio", () => {
    const store = new MemoryStorage();
    const sm = new SoundManager(store);

    expect(sm.isEnabled()).toBe(false);
    expect(() => sm.play("correct")).not.toThrow();

    expect(sm.toggle()).toBe(true);
    expect(sm.isEnabled()).toBe(true);
    expect(() => sm.play("correct")).not.toThrow();
    expect(() => sm.play("wrong")).not.toThrow();
    expect(() => sm.play("milestone")).not.toThrow();
    expect(() => sm.play("gameEndGood")).not.toThrow();
    expect(() => sm.play("gameEndBad")).not.toThrow();

    const smReloaded = new SoundManager(store);
    expect(smReloaded.isEnabled()).toBe(true);

    smReloaded.setEnabled(false);
    expect(smReloaded.isEnabled()).toBe(false);
  });
});
