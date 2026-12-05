import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import {
  selectSpanishMaleVoice,
  speechText,
  SPEECH_SEGMENT_LENGTH,
  splitSpeech,
} from "./voice-text";
import { playVoiceQueue } from "./voice-queue";

export type VoiceTarget = `${number}` | `${number}:notice:${number}`;

type VoiceStatus = "preparing" | "playing" | "ready";
type Playback = {
  target: VoiceTarget;
  controller: AbortController;
  resume?: () => void;
};

const autoKey = "vigia-som-auto-voice";

function playWav(
  wav: string,
  signal: AbortSignal,
  update: (status: VoiceStatus) => void,
  session: Playback,
) {
  return new Promise<boolean>((resolve) => {
    const bytes = Uint8Array.from(atob(wav), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    const audio = new Audio(url);
    let finished = false;
    const finish = (played: boolean) => {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", abort);
      session.resume = undefined;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(played);
    };
    const abort = () => finish(false);
    const play = () => {
      if (finished || signal.aborted) return;
      void audio
        .play()
        .then(() => {
          if (!finished && !signal.aborted) update("playing");
        })
        .catch((error) => {
          if (finished || signal.aborted) return;
          if (error instanceof Error && error.name === "NotAllowedError") {
            session.resume = play;
            update("ready");
          } else finish(false);
        });
    };
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);
    signal.addEventListener("abort", abort, { once: true });
    play();
  });
}

function playOnDevice(
  text: string,
  signal: AbortSignal,
  update: (status: VoiceStatus) => void,
  localOnly = false,
) {
  return new Promise<boolean>((resolve) => {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      resolve(false);
      return;
    }
    const engine = window.speechSynthesis;
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const voices = engine.getVoices();
    const available = localOnly ? voices.filter((option) => option.localService) : voices;
    const voice = selectSpanishMaleVoice(available) ??
      (localOnly ? available.find((option) => /^es(?:[-_]|$)/i.test(option.lang)) : undefined);
    if (localOnly && !voice) {
      resolve(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang ?? "es-NI";
    utterance.rate = 0.94;
    utterance.pitch = 1.1;
    const finish = (played: boolean) => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      utterance.onstart = null;
      utterance.onend = null;
      utterance.onerror = null;
      resolve(played);
    };
    const abort = () => {
      finish(false);
      engine.cancel();
    };
    const timer = window.setTimeout(abort, 32_000);
    utterance.onstart = () => update("playing");
    utterance.onend = () => finish(true);
    utterance.onerror = () => finish(false);
    signal.addEventListener("abort", abort, { once: true });
    engine.speak(utterance);
  });
}

export function useSomVoice(open: boolean, owner?: string) {
  const [auto, setAuto] = useState(false);
  const [active, setActive] = useState<{ target: VoiceTarget; status: VoiceStatus } | null>(null);
  const playback = useRef<Playback | null>(null);
  const interrupted = useRef<{ target: VoiceTarget; text: string; offset: number } | null>(null);
  const audioCache = useRef(new Map<string, string>());

  useEffect(() => {
    try {
      setAuto(localStorage.getItem(autoKey) === "1");
    } catch {
      /* unavailable storage */
    }
  }, []);

  const stop = useCallback(() => {
    const current = playback.current;
    playback.current = null;
    current?.controller.abort();
    interrupted.current = null;
    setActive(null);
  }, []);

  useEffect(() => {
    stop();
    const cache = audioCache.current;
    cache.clear();
    return () => {
      playback.current?.controller.abort();
      cache.clear();
    };
  }, [open, owner, stop]);

  const toggleAuto = () => {
    const next = !auto;
    setAuto(next);
    try {
      localStorage.setItem(autoKey, next ? "1" : "0");
    } catch {
      /* unavailable storage */
    }
  };

  const play = useCallback(
    async (target: VoiceTarget, element: HTMLElement, options?: { localOnly?: boolean; cloudOnly?: boolean }) => {
      if (playback.current?.target === target && playback.current.resume) {
        playback.current.resume();
        return;
      }
      const text = speechText(element);
      const previous = interrupted.current;
      const offset = previous?.target === target && previous.text === text ? previous.offset : 0;
      stop();
      const segments = splitSpeech(text, SPEECH_SEGMENT_LENGTH, 130);
      if (!segments.length) return;
      const current: Playback = { target, controller: new AbortController() };
      playback.current = current;
      const signal = current.controller.signal;
      const update = (status: VoiceStatus) => {
        if (playback.current === current) setActive({ target, status });
      };
      update("preparing");
      try {
        const prepareCloud = options?.localOnly ? null : Promise.all([
          supabase?.auth.getSession().catch(() => null),
          import("./voice-api").catch(() => null),
        ]);
        const generate = async (text: string) => {
          if (!prepareCloud) return null;
          const cache = audioCache.current;
          const cached = cache.get(text);
          if (cached) {
            cache.delete(text);
            cache.set(text, cached);
            return cached;
          }
          const [session, api] = await prepareCloud;
          const token = session?.data.session?.access_token;
          if (signal.aborted || !token || !api) return null;
          const wav = await api
            .somVoiceFn({ data: { accessToken: token, text }, signal })
            .catch(() => null);
          if (!wav || signal.aborted) return null;
          cache.set(text, wav);
          if (cache.size > 4) {
            const oldest = cache.keys().next().value;
            if (oldest) cache.delete(oldest);
          }
          return wav;
        };
        const unread = await playVoiceQueue(
          segments,
          {
            signal,
            generate,
            prepare: () => update("preparing"),
            playAudio: (wav) => playWav(wav, signal, update, current),
            playOnDevice: options?.cloudOnly
              ? undefined
              : (text) => playOnDevice(text, signal, update, options?.localOnly),
          },
          offset,
        );
        if (unread < segments.length && !signal.aborted) {
          interrupted.current = { target, text, offset: unread };
          audioCache.current.delete(segments[unread]);
          toast.info(
            unread > 0
              ? "Se pausó la voz. Tocá «Escuchar» para continuar."
              : options?.localOnly
                ? "La respuesta privada está en el chat. No hay una voz en español instalada en este dispositivo."
                : options?.cloudOnly
                  ? "La voz de Sôm no está disponible en este momento. Podés leer esta respuesta en el chat."
                  : "No se pudo reproducir la voz. Tocá «Escuchar» para volver a intentar.",
          );
        }
      } catch {
        if (!signal.aborted) toast.info("No se pudo reproducir la voz en este momento.");
      } finally {
        if (playback.current === current) {
          current.controller.abort();
          playback.current = null;
          setActive(null);
        }
      }
    },
    [stop],
  );

  return { auto, active, play, stop, toggleAuto, resume: () => playback.current?.resume?.() };
}
