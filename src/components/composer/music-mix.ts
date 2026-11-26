"use client";

import type { AudioMix } from "@/lib/types";
import { ensureAacEncoder } from "./client-media";

const RATE = 48_000;
/** Durée des fondus d'entrée et de sortie de la musique (s). */
const FADE_IN = 0.6;
const FADE_OUT = 2;

async function decode(ctx: BaseAudioContext, blob: Blob): Promise<AudioBuffer | null> {
  try {
    // decodeAudioData détache le tampon : une copie fraîche à chaque appel.
    return await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

/** Durée d'un fichier audio (ms), lue par le navigateur. */
export function audioDuration(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const d = audio.duration;
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) && d > 0 ? Math.round(d * 1000) : null);
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    audio.src = url;
  });
}

/**
 * Vidéo + musique → nouveau MP4, entièrement dans le navigateur.
 * L'image n'est pas réencodée (paquets H.264 copiés tels quels) : seul le son est recalculé,
 * son d'origine et musique mélangés selon les volumes, avec fondus. La musique boucle si elle est plus courte.
 */
export async function mixMusic(video: Blob, music: Blob, mix: AudioMix, onProgress?: (p: number) => void): Promise<File> {
  const { ALL_FORMATS, AudioBufferSource, BlobSource, BufferTarget, canEncodeAudio, EncodedPacketSink, EncodedVideoPacketSource, Input, Mp4OutputFormat, Output, Quality } =
    await import("mediabunny");

  await ensureAacEncoder();
  if (!(await canEncodeAudio("aac"))) throw new Error("Ce navigateur ne sait pas encoder le son : utilise Chrome ou Safari à jour");

  const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error("Aucune piste vidéo dans ce fichier");
  const [codec, duration, rotation, decoderConfig] = await Promise.all([track.getCodec(), input.computeDuration(), track.getRotation(), track.getDecoderConfig()]);
  if (!codec || !decoderConfig) throw new Error("Format vidéo non pris en charge pour le mixage");
  if (!duration) throw new Error("Durée de la vidéo illisible");

  // 1. Le son : mélange hors ligne, à la durée exacte de la vidéo.
  onProgress?.(0.05);
  const offline = new OfflineAudioContext(2, Math.ceil(duration * RATE), RATE);
  const [original, song] = await Promise.all([decode(offline, video), decode(offline, music)]);
  if (!song) throw new Error("Musique illisible : utilise un MP3, M4A ou WAV");

  if (original && mix.originalVolume > 0) {
    const src = offline.createBufferSource();
    src.buffer = original;
    const gain = offline.createGain();
    gain.gain.value = mix.originalVolume;
    src.connect(gain).connect(offline.destination);
    src.start(0);
  }

  const src = offline.createBufferSource();
  src.buffer = song;
  src.loop = true;
  const gain = offline.createGain();
  const v = mix.musicVolume;
  if (mix.fade && duration > FADE_IN + FADE_OUT) {
    gain.gain.setValueAtTime(0, 0);
    gain.gain.linearRampToValueAtTime(v, FADE_IN);
    gain.gain.setValueAtTime(v, duration - FADE_OUT);
    gain.gain.linearRampToValueAtTime(0, duration);
  } else {
    gain.gain.setValueAtTime(v, 0);
  }
  src.connect(gain).connect(offline.destination);
  src.start(0, Math.min(mix.offsetMs / 1000, Math.max(0, song.duration - 0.05)));
  const rendered = await offline.startRendering();
  onProgress?.(0.3);

  // 2. Le fichier : image copiée, son encodé en AAC.
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const videoSource = new EncodedVideoPacketSource(codec);
  output.addVideoTrack(videoSource, { rotation });
  const audioSource = new AudioBufferSource({ codec: "aac", quality: new Quality({ bitrate: 192_000 }) });
  output.addAudioTrack(audioSource);
  await output.start();

  const copyVideo = async () => {
    const sink = new EncodedPacketSink(track);
    let first = true;
    for await (const packet of sink.packets()) {
      await videoSource.add(packet, first ? { decoderConfig } : undefined);
      first = false;
      onProgress?.(0.3 + 0.6 * Math.min(1, packet.timestamp / duration));
    }
    videoSource.close();
  };
  const writeAudio = async () => {
    await audioSource.add(rendered);
    audioSource.close();
  };
  await Promise.all([copyVideo(), writeAudio()]);
  await output.finalize();
  onProgress?.(1);

  const buffer = output.target.buffer;
  if (!buffer) throw new Error("Mixage impossible");
  return new File([buffer], "video-musique.mp4", { type: "video/mp4" });
}
