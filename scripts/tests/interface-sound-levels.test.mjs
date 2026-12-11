import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("los efectos de Vigía quedan audibles y con margen antes del máximo digital", () => {
  for (const cue of ["key", "open", "close", "navigate", "scan", "switch", "off", "saved", "removed"]) {
    const wav = readFileSync(new URL(`../../public/audio/${cue}.wav`, import.meta.url));
    assert.equal(wav.toString("ascii", 8, 12), "WAVE");
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt16LE(34), 16);
    let offset = 12;
    while (offset < wav.length && wav.toString("ascii", offset, offset + 4) !== "data") {
      const size = wav.readUInt32LE(offset + 4);
      offset += 8 + size + (size % 2);
    }
    const dataLength = wav.readUInt32LE(offset + 4);
    let peak = 0;
    let sum = 0;
    for (let index = offset + 8; index < offset + 8 + dataLength; index += 2) {
      const sample = wav.readInt16LE(index);
      peak = Math.max(peak, Math.abs(sample));
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / (dataLength / 2));
    assert.ok(rms >= 2750 && rms <= 4500, `${cue}: RMS ${rms}`);
    assert.ok(peak <= 22000, `${cue}: pico ${peak}`);
  }
});
