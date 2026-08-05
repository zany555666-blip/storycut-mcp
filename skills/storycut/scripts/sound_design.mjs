#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const valueAfter = (flag, fallback) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const plan = JSON.parse(readFileSync(resolve(valueAfter("--plan", "")), "utf8"));
const output = resolve(valueAfter("--output", "generated-sound-design.wav"));
const sampleRate = 48000;
const channels = 2;
const frames = Math.ceil((plan.durationMs / 1000) * sampleRate);
const pcm = new Int16Array(frames * channels);
let seed = 0x51f15e;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0xffffffff * 2 - 1;
};
const add = (timeMs, durationMs, generator, gain) => {
  const start = Math.max(0, Math.round(timeMs / 1000 * sampleRate));
  const count = Math.min(frames - start, Math.round(durationMs / 1000 * sampleRate));
  for (let index = 0; index < count; index += 1) {
    const value = generator(index / sampleRate, index / Math.max(1, count)) * gain;
    for (let channel = 0; channel < channels; channel += 1) {
      const offset = (start + index) * channels + channel;
      pcm[offset] = Math.max(-32768, Math.min(32767, pcm[offset] + Math.round(value * 32767)));
    }
  }
};
const beatMs = Number(plan.beatMs ?? 500);
for (let time = 0; time < plan.durationMs; time += beatMs) {
  add(time, 130, (t) => Math.sin(2 * Math.PI * (62 - t * 90) * t) * Math.exp(-t * 28), time % (beatMs * 4) < 1 ? 0.16 : 0.07);
}
const boundaries = [...new Set((plan.shots ?? []).filter((shot) => shot.timelineInMs > 0 && ["flash", "whip"].includes(shot.transition)).map((shot) => shot.timelineInMs))];
for (const time of boundaries) {
  add(time - 170, 240, (_t, progress) => random() * Math.sin(Math.PI * progress) * (0.3 + progress), 0.10);
  add(time, 320, (t) => (Math.sin(2 * Math.PI * (92 - t * 110) * t) + random() * 0.22) * Math.exp(-t * 10), 0.24);
}

const dataBytes = pcm.byteLength;
const buffer = Buffer.alloc(44 + dataBytes);
buffer.write("RIFF", 0); buffer.writeUInt32LE(36 + dataBytes, 4); buffer.write("WAVE", 8);
buffer.write("fmt ", 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20);
buffer.writeUInt16LE(channels, 22); buffer.writeUInt32LE(sampleRate, 24);
buffer.writeUInt32LE(sampleRate * channels * 2, 28); buffer.writeUInt16LE(channels * 2, 32);
buffer.writeUInt16LE(16, 34); buffer.write("data", 36); buffer.writeUInt32LE(dataBytes, 40);
Buffer.from(pcm.buffer).copy(buffer, 44);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, buffer);
console.log(output);
