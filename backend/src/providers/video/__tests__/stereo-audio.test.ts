/**
 * A downloaded video's audio always lands as stereo (decided 2026-11-30).
 * YouTube serves some audio in 5.1 as well (formats 256, 258), and a part muxed
 * from the TV client's halves landed with 6-channel audio. Stereo AAC is copied
 * as it is; anything else is encoded once, to two channels.
 */
import { describe, it, expect } from "vitest"
import { fitsStereo, needsStereoEncode, sectionMuxArgs, stereoAudioArgs, stereoDownmixArgs, STEREO_CHANNELS } from "../stereo-audio.js"

const audioArgs = (args: string[]) => args.slice(args.indexOf("-c:v") + 2, args.indexOf("-movflags"))

describe("the section mux", () => {
  it("a 6-channel (5.1) audio half is encoded to stereo AAC, the picture copied", () => {
    const args = sectionMuxArgs("/t/p.vid.mp4", "/t/p.aud.m4a", "/t/p.mp4", { codec: "aac", channels: 6 })
    expect(args).toEqual([
      "-y",
      "-i", "/t/p.vid.mp4",
      "-i", "/t/p.aud.m4a",
      "-map", "0:v:0",
      "-map", "1:a:0",
      "-c:v", "copy",
      "-c:a", "aac", "-ac", "2",
      "-movflags", "+faststart",
      "-shortest",
      "/t/p.mp4",
    ])
  })

  it("a stereo AAC half is copied: no second encode", () => {
    const args = sectionMuxArgs("/t/p.vid.mp4", "/t/p.aud.m4a", "/t/p.mp4", { codec: "aac", channels: 2 })
    expect(audioArgs(args)).toEqual(["-c:a", "copy"])
    expect(args).not.toContain("-ac")
  })

  it("the audio muxed is the audio half's, by map — a video half with a sound of its own never wins", () => {
    const args = sectionMuxArgs("/t/v", "/t/a", "/t/o", { codec: "aac", channels: 2 })
    expect(args.slice(args.indexOf("-map"), args.indexOf("-map") + 4)).toEqual(["-map", "0:v:0", "-map", "1:a:0"])
  })

  it.each([
    ["5.1 AAC", { codec: "aac", channels: 6 }],
    ["7.1 AAC", { codec: "aac", channels: 8 }],
    ["mono AAC", { codec: "aac", channels: 1 }],
    ["stereo Opus", { codec: "opus", channels: 2 }],
    ["5.1 E-AC-3", { codec: "eac3", channels: 6 }],
    ["an unknown codec", { codec: null, channels: 2 }],
    ["an unknown channel count", { codec: "aac", channels: null }],
  ] as const)("%s is encoded to stereo AAC", (_name, audio) => {
    expect(needsStereoEncode(audio)).toBe(true)
    expect(stereoAudioArgs(audio)).toEqual(["-c:a", "aac", "-ac", String(STEREO_CHANNELS)])
  })

  it("only stereo AAC is copied", () => {
    expect(needsStereoEncode({ codec: "aac", channels: 2 })).toBe(false)
    expect(stereoAudioArgs({ codec: "aac", channels: 2 })).toEqual(["-c:a", "copy"])
  })

  it("fitsStereo is the one rule: AAC with exactly two channels, nothing else", () => {
    expect(fitsStereo({ codec: "aac", channels: 2 })).toBe(true)
    for (const audio of [
      { codec: "opus", channels: 2 }, { codec: "aac", channels: 1 }, { codec: "aac", channels: 6 },
      { codec: null, channels: 2 }, { codec: "aac", channels: null }, { codec: undefined, channels: undefined },
    ]) {
      expect(fitsStereo(audio), JSON.stringify(audio)).toBe(false)
      expect(needsStereoEncode(audio)).toBe(true)
    }
  })
})

describe("a whole video's downmix", () => {
  it("copies the picture and encodes its first sound to stereo AAC", () => {
    expect(stereoDownmixArgs("/t/in.mp4", "/t/out.mp4")).toEqual([
      "-y",
      "-i", "/t/in.mp4",
      "-map", "0:v:0",
      "-map", "0:a:0",
      "-c:v", "copy",
      "-c:a", "aac", "-ac", "2",
      "-movflags", "+faststart",
      "/t/out.mp4",
    ])
  })
})
