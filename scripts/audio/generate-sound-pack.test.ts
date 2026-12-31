import {
  SAMPLE_RATE,
  appendTailPadding,
  applyCosineTaper,
  encodeWav,
  normalizeAudio,
  removeDcOffset,
} from "./generate-sound-pack";

describe("Audio DSP & Sound Pack Generator", () => {
  it("eliminates DC bias from an audio signal", () => {
    const biasedSignal = new Float32Array([1.5, 2.5, 3.5, 4.5]);
    const centered = removeDcOffset(biasedSignal);

    const mean = centered.reduce((sum, val) => sum + val, 0) / centered.length;
    expect(Math.abs(mean)).toBeLessThan(1e-6);
  });

  it("scales signal peak to target amplitude and handles zero signal", () => {
    const signal = new Float32Array([0.1, -0.5, 0.25]);
    const normalized = normalizeAudio(signal, 0.98);

    let maxPeak = 0;
    for (const sample of normalized) {
      maxPeak = Math.max(maxPeak, Math.abs(sample));
    }
    expect(maxPeak).toBeCloseTo(0.98, 4);

    const zeroSignal = normalizeAudio(new Float32Array([0, 0, 0]), 0.98);
    expect([...zeroSignal]).toEqual([0, 0, 0]);
  });

  it("smoothly tapers start and end samples to zero", () => {
    const buffer = new Float32Array(100).fill(1);
    const tapered = applyCosineTaper(buffer, 10);

    expect(tapered[0]).toBeCloseTo(0, 4);
    expect(tapered[10]).toBeCloseTo(1, 4);
    expect(tapered[89]).toBeCloseTo(1, 4);
    expect(tapered[99]).toBeCloseTo(0, 4);
  });

  it("appends tail padding samples and returns original buffer for non-positive duration", () => {
    const buffer = new Float32Array([0.5, 0.5]);
    const padded = appendTailPadding(buffer, 0.001, 1000);

    expect(padded.length).toBe(3);
    expect(padded[0]).toBe(0.5);
    expect(padded[1]).toBe(0.5);
    expect(padded[2]).toBe(0);

    expect(appendTailPadding(buffer, 0)).toBe(buffer);
  });

  it("produces valid 44-byte RIFF WAVE header for 16-bit mono 48.0kHz audio", () => {
    const sampleCount = 480;
    const samples = new Float32Array(sampleCount).fill(0.5);
    const wavBuffer = encodeWav(samples, SAMPLE_RATE);

    expect(wavBuffer.length).toBe(44 + sampleCount * 2);
    expect(wavBuffer.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wavBuffer.readUInt32LE(4)).toBe(36 + sampleCount * 2);
    expect(wavBuffer.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(wavBuffer.subarray(12, 16).toString("ascii")).toBe("fmt ");
    expect(wavBuffer.readUInt32LE(16)).toBe(16);
    expect(wavBuffer.readUInt16LE(20)).toBe(1);
    expect(wavBuffer.readUInt16LE(22)).toBe(1);
    expect(wavBuffer.readUInt32LE(24)).toBe(48_000);
    expect(wavBuffer.readUInt32LE(28)).toBe(96_000);
    expect(wavBuffer.readUInt16LE(32)).toBe(2);
    expect(wavBuffer.readUInt16LE(34)).toBe(16);
    expect(wavBuffer.subarray(36, 40).toString("ascii")).toBe("data");
    expect(wavBuffer.readUInt32LE(40)).toBe(sampleCount * 2);
  });
});
