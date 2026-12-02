import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function audioMock(initialState = "running") {
  const param = () => ({ value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const master = { ...node(), gain: param() };
  const compressor = node();
  const oscillator = { ...node(), frequency: param(), start: vi.fn(), stop: vi.fn() };
  const envelope = { ...node(), gain: param() };
  const source = { ...node(), start: vi.fn(), buffer: null };
  const context = {
    state: initialState, currentTime: 12, sampleRate: 44100, destination: {},
    resume: vi.fn(async () => { context.state = "running"; }),
    createGain: vi.fn().mockReturnValueOnce(master).mockReturnValue(envelope),
    createDynamicsCompressor: vi.fn(() => compressor),
    createOscillator: vi.fn(() => oscillator),
    createBuffer: vi.fn(() => ({})), createBufferSource: vi.fn(() => source),
    addEventListener: vi.fn(),
  };
  vi.stubGlobal("AudioContext", class { constructor() { return context; } });
  return { context, master, compressor, oscillator, envelope, source };
}

beforeEach(() => { vi.resetModules(); localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("mobile wheel audio", () => {
  it("does not throw without AudioContext or audioSession and reports unavailable", async () => {
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
    const fx = await import("@/lib/wheel-fx");
    const listener = vi.fn();
    const unsubscribe = fx.subscribeAudioAvailability(listener);
    expect(() => fx.unlockAudio()).not.toThrow();
    expect(fx.unlockAudio()).toBeNull();
    expect(listener).toHaveBeenLastCalledWith(false);
    unsubscribe();
  });

  it("requests playback audio and unlocks a suspended context with one silent sample", async () => {
    const audioSession = { type: "auto" };
    vi.stubGlobal("navigator", { audioSession });
    const { context, source } = audioMock("suspended");
    const fx = await import("@/lib/wheel-fx");
    fx.unlockAudio();
    expect(audioSession.type).toBe("playback");
    expect(context.resume).toHaveBeenCalledOnce();
    expect(context.createBuffer).toHaveBeenCalledWith(1, 1, 44100);
    expect(source.start).toHaveBeenCalledWith(0);
  });

  it("still creates audio when setting audioSession throws", async () => {
    vi.stubGlobal("navigator", { get audioSession() { throw new Error("Unsupported"); } });
    const { context } = audioMock();
    const fx = await import("@/lib/wheel-fx");
    expect(fx.unlockAudio()).toBe(context);
  });

  it("supports the legacy Safari constructor", async () => {
    const { context } = audioMock();
    const ctor = window.AudioContext;
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", ctor);
    const fx = await import("@/lib/wheel-fx");
    expect(fx.unlockAudio()).toBe(context);
  });

  it("reports unavailable if the browser rejects AudioContext creation", async () => {
    vi.stubGlobal("AudioContext", class { constructor() { throw new Error("Blocked"); } });
    const fx = await import("@/lib/wheel-fx");
    const listener = vi.fn();
    fx.subscribeAudioAvailability(listener);
    expect(() => fx.unlockAudio()).not.toThrow();
    expect(listener).toHaveBeenLastCalledWith(false);
  });

  it("skips all tones when sound is off", async () => {
    const { context } = audioMock();
    const fx = await import("@/lib/wheel-fx");
    fx.unlockAudio(); fx.setSoundSetting(false);
    fx.startSound(); fx.tickSound(1); fx.winSound(); fx.missSound(); fx.giftSound();
    expect(context.createOscillator).not.toHaveBeenCalled();
  });

  it("waits for an interrupted context to resume before scheduling on its new clock", async () => {
    const { context, oscillator } = audioMock();
    const fx = await import("@/lib/wheel-fx");
    fx.unlockAudio();
    context.state = "interrupted";
    let finish: (() => void) | undefined;
    context.resume.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    fx.startSound();
    expect(context.createOscillator).not.toHaveBeenCalled();
    context.state = "running"; context.currentTime = 20;
    finish?.();
    await Promise.resolve();
    expect(oscillator.start).toHaveBeenCalledWith(20);
  });

  it("drops tones when resume rejects or resolves without running", async () => {
    const { context } = audioMock();
    const fx = await import("@/lib/wheel-fx");
    fx.unlockAudio(); context.state = "suspended";
    context.resume.mockRejectedValueOnce(new Error("Blocked"));
    fx.startSound(); await Promise.resolve(); await Promise.resolve();
    context.resume.mockResolvedValueOnce(undefined);
    fx.startSound(); await Promise.resolve();
    expect(context.createOscillator).not.toHaveBeenCalled();
  });

  it("does not play a queued tone if the guest mutes before resume completes", async () => {
    const { context } = audioMock();
    const fx = await import("@/lib/wheel-fx");
    fx.unlockAudio(); context.state = "suspended";
    fx.startSound(); fx.setSoundSetting(false);
    await Promise.resolve();
    expect(context.createOscillator).not.toHaveBeenCalled();
  });

  it("never schedules a tone if resume never completes", async () => {
    const { context } = audioMock("suspended");
    context.resume.mockImplementation(() => new Promise<void>(() => {}));
    const fx = await import("@/lib/wheel-fx");
    fx.unlockAudio(); fx.startSound();
    await Promise.resolve();
    expect(context.createOscillator).not.toHaveBeenCalled();
  });

  it("reports suspended audio and recovers after another tap", async () => {
    const { context } = audioMock("suspended");
    context.resume.mockResolvedValueOnce(undefined);
    const fx = await import("@/lib/wheel-fx");
    const listener = vi.fn();
    fx.subscribeAudioAvailability(listener);
    fx.unlockAudio(); await Promise.resolve();
    expect(listener).toHaveBeenLastCalledWith(false);
    fx.unlockAudio(); await Promise.resolve();
    expect(listener).toHaveBeenLastCalledWith(true);
  });

  it("routes raised tick and fanfare gains through a 0.9 master and compressor", async () => {
    const { context, master, compressor, envelope } = audioMock();
    const fx = await import("@/lib/wheel-fx");
    fx.unlockAudio(); fx.tickSound(1);
    expect(master.gain.value).toBe(0.9);
    expect(master.connect).toHaveBeenCalledWith(compressor);
    expect(compressor.connect).toHaveBeenCalledWith(context.destination);
    expect(envelope.connect).toHaveBeenCalledWith(master);
    expect(envelope.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(expect.closeTo(0.12, 8), 12.01);
    envelope.gain.exponentialRampToValueAtTime.mockClear();
    fx.winSound();
    expect(envelope.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.25, 12.01);
  });
});