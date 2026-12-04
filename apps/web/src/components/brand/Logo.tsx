/**
 * BotBricks mark: seven bricks stacked into a speech bubble. The coral brick in the middle is the AI voice:
 * agents are built brick by brick, and they talk. Colours come from the theme, so it works in light and dark.
 */
const BRICKS: { x: number; y: number; w: number; accent?: boolean }[] = [
  { x: 9, y: 7, w: 14.5 }, { x: 25.5, y: 7, w: 14.5 },
  { x: 4, y: 18, w: 11 }, { x: 17, y: 18, w: 14, accent: true }, { x: 33, y: 18, w: 11 },
  { x: 9, y: 29, w: 14.5 }, { x: 25.5, y: 29, w: 14.5 },
];

export function LogoMark({ className = "h-8 w-8", animated = false, mono = false }: { className?: string; animated?: boolean; mono?: boolean }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true" focusable="false">
      {BRICKS.map((b, i) => (
        <rect key={i} x={b.x} y={b.y} width={b.w} height={9} rx={2.4}
          className={`${mono ? "fill-current" : b.accent ? "fill-coral" : "fill-brand"} ${animated ? "animate-brick-in" : ""}`}
          style={animated ? { animationDelay: `${i * 90}ms`, transformBox: "fill-box", transformOrigin: "center" } : undefined} />
      ))}
      <path d="M10.5 37.5 L8 45.5 L19.5 37.5 Z" strokeLinejoin="round" strokeWidth={1.5}
        className={`${mono ? "fill-current stroke-current" : "fill-brand stroke-brand"} ${animated ? "animate-brick-in" : ""}`}
        style={animated ? { animationDelay: `${BRICKS.length * 90}ms`, transformBox: "fill-box", transformOrigin: "top left" } : undefined} />
    </svg>
  );
}

export function Logo({ className = "", markClass = "h-8 w-8", textClass = "text-xl", animated = false }: { className?: string; markClass?: string; textClass?: string; animated?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark className={markClass} animated={animated} />
      <span className={`font-display font-bold tracking-tight text-slate-900 ${textClass}`}>Bot<span className="text-brand">Bricks</span></span>
    </span>
  );
}
