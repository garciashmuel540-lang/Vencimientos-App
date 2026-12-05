import { useCallback, useEffect, useRef, useState } from "react";

type SpeechInput = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechBrowser = Window & {
  SpeechRecognition?: new () => SpeechInput;
  webkitSpeechRecognition?: new () => SpeechInput;
};
type Phase = "listening" | "thinking" | "speaking";
type Session = {
  listen: () => void;
  recognition?: SpeechInput;
  timer?: number;
  phase: Phase;
  retried: boolean;
};

export function useSomLive(
  open: boolean,
  owner: string | undefined,
  onQuestion: (text: string) => void,
  stopPlayback: () => void,
) {
  const [phase, setPhase] = useState<Phase | null>(null);
  const [notice, setNotice] = useState("");
  const active = useRef<Session | null>(null);
  const question = useRef(onQuestion);
  question.current = onQuestion;

  const stop = useCallback((message = "") => {
    const session = active.current;
    active.current = null;
    if (session) {
      stopPlayback();
      window.clearTimeout(session.timer);
      const recognition = session.recognition;
      if (recognition) {
        recognition.onresult = recognition.onend = recognition.onerror = null;
        try { recognition.abort(); } catch { /* La sesión pudo haber terminado. */ }
      }
    }
    setPhase(null);
    setNotice(message);
  }, [stopPlayback]);

  useEffect(() => {
    if (!open) return;
    const hide = () => {
      if (document.hidden && active.current) stop();
    };
    const close = () => {
      if (active.current) stop();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", close);
    return () => {
      close();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", close);
    };
  }, [open, owner, stop]);

  function start() {
    if (active.current || !open || document.hidden) return;
    const browser = window as SpeechBrowser;
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Recognition) {
      setNotice("El reconocimiento de voz no está disponible aquí. Podés seguir escribiendo a Sôm.");
      return;
    }

    const createRecognition = () => new Recognition();
    const session: Session = { listen, phase: "listening", retried: false };
    active.current = session;
    setNotice("");
    listen();

    function listen() {
      if (active.current !== session || document.hidden) return;
      session.phase = "listening";
      setPhase("listening");
      let recognition: SpeechInput;
      try {
        recognition = createRecognition();
      } catch {
        stop("No se pudo preparar el reconocimiento de voz. Podés seguir escribiendo a Sôm.");
        return;
      }
      session.recognition = recognition;
      recognition.lang = "es-NI";
      recognition.continuous = false;
      recognition.interimResults = false;
      let text = "";

      recognition.onresult = ({ results, resultIndex }) => {
        if (active.current !== session || session.recognition !== recognition) return;
        text = Array.from(results).slice(resultIndex)
          .filter((result) => result.isFinal).map((result) => result[0].transcript.trim()).join(" ").trim();
        if (text) {
          try { recognition.stop(); } catch { /* onend entrega el último resultado. */ }
        }
      };
      recognition.onerror = ({ error }) => {
        if (active.current !== session || session.recognition !== recognition || error === "no-speech") return;
        stop(error === "not-allowed" || error === "service-not-allowed"
          ? "Activá el permiso de micrófono para conversar con Sôm."
          : "Se interrumpió el reconocimiento de voz. Podés iniciar otra vez o escribir a Sôm.");
      };
      recognition.onend = () => {
        if (active.current !== session || session.recognition !== recognition) return;
        window.clearTimeout(session.timer);
        session.recognition = undefined;
        if (text) {
          session.retried = false;
          session.phase = "thinking";
          setPhase("thinking");
          question.current(text);
        } else if (!session.retried) {
          session.retried = true;
          session.timer = window.setTimeout(listen, 350);
        } else {
          stop("No te escuché. Tocá «Conversar en vivo» para volver a empezar.");
        }
      };

      try {
        recognition.start();
        session.timer = window.setTimeout(() => {
          if (active.current === session && session.recognition === recognition) {
            stop("La escucha terminó. Tocá «Conversar en vivo» para volver a empezar.");
          }
        }, 40_000);
      } catch {
        stop("No se pudo abrir el micrófono. Revisá el permiso e intentá de nuevo.");
      }
    }
  }

  async function reply(speak?: () => Promise<void>) {
    const session = active.current;
    if (!session || session.phase !== "thinking") return;
    if (speak) {
      session.phase = "speaking";
      setPhase("speaking");
      try { await speak(); } catch { /* La respuesta queda disponible en el chat. */ }
    }
    if (active.current === session) session.listen();
  }

  return { phase, notice, start, stop, reply };
}
