import { useId } from "react";
import { cn } from "@/lib/utils";

export type MascotMood =
  | "happy"
  | "thinking"
  | "sleeping"
  | "wave"
  | "attentive"
  | "replying"
  | "speaking"
  | "patronus";

interface MascotProps {
  mood?: MascotMood;
  className?: string;
  size?: number;
  showBubble?: boolean;
  thought?: string;
  wearingCap?: boolean;
}

const expressions: Partial<Record<MascotMood, string>> = {
  happy: "😋",
  sleeping: "💤",
  wave: "👋",
  patronus: "✨",
};

export function SomThinkingDots() {
  return (
    <span className="som-thinking-dots" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

export function Mascot({
  mood = "happy",
  className,
  size = 120,
  showBubble = false,
  thought,
  wearingCap = false,
}: MascotProps) {
  const id = useId();
  const paint = (part: string) => "url(#" + id + "-" + part + ")";
  const thinking = mood === "thinking";
  const patronus = mood === "patronus";
  const thinkingBubble = thinking && !thought;
  const bubble = thought ?? expressions[mood];

  return (
    <div
      className={cn("relative inline-flex flex-col items-center gap-2", className)}
      data-som-mood={mood}
      data-som-cap={wearingCap ? "true" : "false"}
    >
      {showBubble && (bubble || thinkingBubble) && (
        <span
          className={cn(
            "som-thought",
            (thought || thinkingBubble) && "som-thought-visible",
            thinkingBubble && "som-thought-thinking",
          )}
          aria-hidden="true"
        >
          {thinkingBubble ? <SomThinkingDots /> : bubble}
        </span>
      )}
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        className="som-figure select-none overflow-visible"
        role="img"
        aria-label="Sôm, la naranja de Vigía"
      >
        <title>Sôm, la naranja de Vigía</title>
        <defs>
          <radialGradient id={id + "-peel"} cx=".32" cy=".27" r=".76">
            <stop stopColor="#fff4ad" />
            <stop offset=".22" stopColor="#ffc65a" />
            <stop offset=".54" stopColor="#ff9b28" />
            <stop offset=".81" stopColor="#f17519" />
            <stop offset=".95" stopColor="#ce5120" />
            <stop offset="1" stopColor="#ee8944" />
          </radialGradient>
          <linearGradient id={id + "-leaf"} x2=".8" y2="1">
            <stop stopColor="#effa96" />
            <stop offset=".42" stopColor="#9ed160" />
            <stop offset="1" stopColor="#46804f" />
          </linearGradient>
          <radialGradient id={id + "-cheek"}>
            <stop stopColor="#f15e72" />
            <stop offset="1" stopColor="#ff9b6a" stopOpacity=".1" />
          </radialGradient>
          <radialGradient id={id + "-shadow"}>
            <stop stopColor="#954528" stopOpacity=".32" />
            <stop offset="1" stopColor="#954528" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id + "-glint"} x2=".6" y2="1">
            <stop stopColor="white" stopOpacity=".94" />
            <stop offset="1" stopColor="#fffad8" stopOpacity=".12" />
          </linearGradient>
          <linearGradient id={id + "-cap-crown"} x1=".2" y1="0" x2=".8" y2="1">
            <stop stopColor="#2f6fb0" />
            <stop offset=".48" stopColor="#1b4675" />
            <stop offset="1" stopColor="#0f2947" />
          </linearGradient>
          <linearGradient id={id + "-cap-brim"} x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#245a93" />
            <stop offset=".55" stopColor="#123155" />
            <stop offset="1" stopColor="#0b1f38" />
          </linearGradient>
          <radialGradient id={id + "-patronus-aura"} cx=".5" cy=".5" r=".5">
            <stop stopColor="#e8f9ff" stopOpacity=".95" />
            <stop offset=".38" stopColor="#7ad9ff" stopOpacity=".58" />
            <stop offset=".75" stopColor="#3fa5f5" stopOpacity=".18" />
            <stop offset="1" stopColor="#3fa5f5" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id + "-wand-wood"} x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#7d4f2d" />
            <stop offset=".55" stopColor="#4f2f1a" />
            <stop offset="1" stopColor="#2f1a0d" />
          </linearGradient>
          <filter id={id + "-magic-glow"} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <ellipse cx="50" cy="92" rx="33" ry="6" fill={paint("shadow")} />

        {patronus && (
          <g className="som-patronus-backdrop" aria-hidden="true">
            <circle cx="84" cy="24" r="22" fill={paint("patronus-aura")} className="som-patronus-glow" />
            <circle cx="84" cy="24" r="10" fill="none" stroke="#c8f2ff" strokeWidth="1.4" className="som-patronus-ring" />
            <circle cx="84" cy="24" r="15" fill="none" stroke="#8de0ff" strokeWidth="1" className="som-patronus-ring som-patronus-ring-2" />
          </g>
        )}

        <g className="som-body">
          <g fill={paint("peel")} stroke="#d06c2b" strokeWidth="1">
            <ellipse cx="36" cy="84" rx="8" ry="6" />
            <ellipse cx="65" cy="84" rx="8" ry="6" />
            <path
              className={mood === "wave" ? "som-wave" : undefined}
              d="M20 65C10 71 2 57 5 50c2-5 7-2 8 3l9 4Z"
            />
            {!thinking && !patronus && <path d="M82 57c12-1 15 9 10 13-5 4-10-2-13-5Z" />}
            <path d="M50 23C31 16 13 30 12 53 10 74 25 87 49 88c24 1 41-13 40-34-1-23-17-38-39-31Z" />
          </g>

          <g className={wearingCap ? "som-stem-tucked" : undefined}>
            <path
              d="M47 25q-6-7-3-15"
              fill="none"
              stroke="#845732"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <g className="som-leaf">
              <path
                d="M47 22C44 11 57 2 77 7 71 20 59 27 47 22Z"
                fill={paint("leaf")}
                stroke="#659656"
                strokeWidth="1"
              />
              <path d="M49 21q10-8 20-11" fill="none" stroke="#e2f392" strokeWidth="1.3" />
            </g>
          </g>

          <ellipse
            cx="32"
            cy="35"
            rx="10"
            ry="4.2"
            transform="rotate(-32 32 35)"
            fill={paint("glint")}
          />
          <ellipse cx="21" cy="44" rx="2" ry="2.8" fill="#fff3bc" />
          <path
            d="M66 78q10-3 15-11"
            fill="none"
            stroke="#ffc782"
            strokeWidth="2"
            strokeLinecap="round"
            opacity=".65"
          />
          <g fill="#e98123">
            <circle cx="71" cy="34" r="1" />
            <circle cx="75" cy="38" r=".8" />
            <circle cx="70" cy="40" r=".7" />
          </g>
          <g fill={paint("cheek")}>
            <ellipse cx="29" cy="62" rx="9" ry="6" />
            <ellipse cx="72" cy="62" rx="9" ry="6" />
          </g>

          {mood === "sleeping" ? (
            <path
              d="M31 55q5 5 10 0m17 0q5 5 10 0"
              fill="none"
              stroke="#503224"
              strokeWidth="3"
              strokeLinecap="round"
            />
          ) : (
            <g className="som-eyes">
              <g className="som-pupils">
                <ellipse cx="36" cy="54" rx="4.5" ry="5.5" fill="#503224" />
                <ellipse cx="64" cy="54" rx="4.5" ry="5.5" fill="#503224" />
                <circle cx="35" cy="52" r="1.5" fill="white" />
                <circle cx="63" cy="52" r="1.5" fill="white" />
                {patronus && (
                  <>
                    <circle cx="37.5" cy="55.5" r=".9" fill="#c8f2ff" />
                    <circle cx="65.5" cy="55.5" r=".9" fill="#c8f2ff" />
                  </>
                )}
              </g>
            </g>
          )}

          <g fill="none" stroke="#392a24" strokeWidth="2.7" strokeLinecap="round">
            <rect x="23" y="44" width="25" height="20" rx="8" />
            <rect x="52" y="44" width="25" height="20" rx="8" />
            <path d="M48 52q2-4 4 0M23 49l-6-2m60 2 6-2" />
          </g>

          {patronus && (
            <g className="som-scar" filter={paint("magic-glow")} aria-hidden="true">
              <path
                d="M54 30l-4 5.5 3.5.4-2.8 5.6 5.6-6.2-3.4-.5 3.1-4.8Z"
                fill="#ffe97d"
                stroke="#d97706"
                strokeWidth=".65"
                strokeLinejoin="round"
              />
            </g>
          )}

          {thinking && (
            <path
              className="som-thinking-brow"
              d="M55 40q7-5 14-1"
              fill="none"
              stroke="#613621"
              strokeWidth="2"
              strokeLinecap="round"
            />
          )}
          {mood === "speaking" ? (
            <path
              className="som-speaking-mouth"
              d="M44 69q6-3 12 0q-2 7-6 7t-6-7Z"
              fill="#613621"
            />
          ) : (
            <path
              className={mood === "happy" || mood === "wave" ? "som-smile" : undefined}
              d={
                thinking
                  ? "M45 69q4-2.5 8-0.5"
                  : patronus
                    ? "M44 68q6 5.5 12 0"
                    : "M43 68q7 8 14 0"
              }
              fill="none"
              stroke="#613621"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          )}

          {thinking && (
            <path
              className="som-thinking-arm"
              d="M86 58c4 1 5 6 2 11-4 6-15 9-24 7-3-1-5-3-4-5 1-3 5-2 8-2 6 0 10-3 13-7 2-3 3-4 5-4Z"
              fill={paint("peel")}
              stroke="#b65a29"
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
          )}

          {patronus && (
            <g className="som-wand-arm">
              <path
                d="M80 57c5-2 10-7 13-11 2-2 5-1 5 2 0 4-5 11-11 15-4 2-7-1-7-6Z"
                fill={paint("peel")}
                stroke="#b65a29"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <g className="som-wand" transform="translate(88 49) rotate(-42)">
                <path
                  d="M0 -1.5 L20 -0.7 L20 0.7 L0 1.5 Z"
                  fill={paint("wand-wood")}
                  stroke="#2a160b"
                  strokeWidth=".5"
                />
                <path d="M2 -1.2v2.4M5 -1.1v2.2" stroke="#9e6d43" strokeWidth=".7" />
                <circle
                  cx="21"
                  cy="0"
                  r="3.2"
                  fill="#ffffff"
                  filter={paint("magic-glow")}
                  className="som-wand-tip"
                />
              </g>
            </g>
          )}

          {(mood === "happy" || mood === "wave") && (
            <path
              className="som-silly-face"
              opacity="0"
              d="M43 68q7 4 14 0q-2 11-7 10q-6-1-7-10Z"
              fill="#613621"
            />
          )}

          <path
            d="M48 79l-9-4v10l9-3m4-3 9-4v10l-9-3"
            fill="#176157"
            stroke="#104a43"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <rect
            x="47"
            y="77"
            width="6"
            height="7"
            rx="2"
            fill="#268275"
            stroke="#104a43"
            strokeWidth="1"
          />

          {wearingCap && (
            <g className="som-cap-group" aria-hidden="true">
              {/* Sombra suave de la gorra sobre la frente */}
              <path
                d="M22 36 Q50 43 79 34 L77 39 Q50 46 24 39 Z"
                fill="#5e2a0e"
                opacity=".28"
              />
              {/* Botón superior */}
              <ellipse cx="48" cy="12" rx="3.2" ry="1.8" fill="#0f2947" stroke="#2f6fb0" strokeWidth=".6" />
              {/* Copa (corona) estructurada */}
              <path
                d="M21 35 C20 19 33 11 49 11 C65 11 76 19 77 33 Q50 40 21 35 Z"
                fill={paint("cap-crown")}
                stroke="#0c2038"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              {/* Costuras de paneles */}
              <path
                d="M49 11 C46 19 45 27 45 36.5 M49 11 C53 19 56 26 59 35.5 M33 15 C31 22 30 28 31 35.5"
                fill="none"
                stroke="#4a8cd0"
                strokeWidth=".7"
                opacity=".38"
              />
              {/* Parche frontal AMPM */}
              <rect
                x="35.5"
                y="19.5"
                width="27"
                height="11.5"
                rx="3"
                fill="#ffffff"
                opacity=".14"
              />
              <text
                x="49"
                y="28.5"
                textAnchor="middle"
                fill="#ffffff"
                fontSize="8.6"
                fontWeight="900"
                letterSpacing="0.35"
                style={{ fontFamily: "system-ui, -apple-system, sans-serif" }}
              >
                AMPM
              </text>
              {/* Visera curva hacia el frente */}
              <path
                d="M24 34 Q52 29 89 35 Q92 36 88 38.5 Q62 43 22 37.5 Z"
                fill={paint("cap-brim")}
                stroke="#0b1f38"
                strokeWidth="1.1"
                strokeLinejoin="round"
              />
              {/* Ribete / brillo superior de la visera */}
              <path
                d="M27 34.4 Q55 30.8 86 35.8"
                fill="none"
                stroke="#7ec0ff"
                strokeWidth="1.1"
                strokeLinecap="round"
                opacity=".7"
              />
            </g>
          )}
        </g>

        {patronus && (
          <g className="som-patronus-spirit" filter={paint("magic-glow")} aria-hidden="true">
            {/* Silueta etérea del ciervo Patronus saliendo de la varita */}
            <path
              d="M78 29c1-3 3-5 6-5 1.8 0 3.2.8 4 2.1l2.8-1.4c.5-.2.9.3.6.7l-1.9 2.3c.6 1.5.5 3.1-.3 4.3-1.4 2.1-4.3 2.7-6.6 1.9l-2.6 2.8c-.4.4-1.1.2-1.1-.4l.3-2.6c-.8-.6-1.4-1.6-1.5-2.7l-2.1 1.1c-.4.2-.8-.3-.5-.6l2.9-2.5Z"
              fill="#e2f7ff"
              opacity=".92"
            />
            {/* Cornamenta luminosa */}
            <path
              d="M84 23l-2-5m0 2l-2.5-1.5M86.5 23.2l2.5-5m-.5 2.2l2.5-1.2"
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            {/* Destellos mágicos flotantes */}
            <path d="M72 18l1 2.2 2.2 1-2.2 1-1 2.2-1-2.2-2.2-1 2.2-1z" fill="#e9fbff" className="som-sparkle som-sparkle-1" />
            <path d="M92 12l.8 1.6 1.6.8-1.6.8-.8 1.6-.8-1.6-1.6-.8 1.6-.8z" fill="#b7eeff" className="som-sparkle som-sparkle-2" />
            <path d="M68 35l.7 1.4 1.4.7-1.4.7-.7 1.4-.7-1.4-1.4-.7 1.4-.7z" fill="#d9f6ff" className="som-sparkle som-sparkle-3" />
          </g>
        )}
      </svg>
    </div>
  );
}
