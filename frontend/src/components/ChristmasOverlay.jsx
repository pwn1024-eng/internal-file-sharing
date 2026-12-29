const SNOWFLAKES = Array.from({ length: 28 }, (_, idx) => ({
  id: idx,
  left: `${(idx * 3.7 + (idx % 3) * 1.9) % 100}%`,
  duration: `${7 + (idx % 6) * 1.4}s`,
  delay: `${-((idx * 0.9) % 10)}s`,
  size: `${10 + (idx % 4) * 4}px`,
  opacity: 0.45 + (idx % 4) * 0.14,
  char: idx % 3 === 0 ? '❄' : idx % 3 === 1 ? '❅' : '•',
}));

export default function ChristmasOverlay() {
  return (
    <div className="christmas-overlay" aria-hidden="true">
      <div className="christmas-snowfall">
        {SNOWFLAKES.map((flake) => (
          <span
            key={flake.id}
            className="snowflake"
            style={{
              left: flake.left,
              animationDuration: flake.duration,
              animationDelay: flake.delay,
              fontSize: flake.size,
              opacity: flake.opacity,
            }}
          >
            {flake.char}
          </span>
        ))}
      </div>

      <div className="santa-flight">
        <div className="santa-bob">
          <span className="santa-sleigh" title="Merry Christmas!">
            <span className="santa-reindeer">🦌🦌</span>
            <span className="santa-driver">🛷🎅</span>
          </span>
        </div>
      </div>
    </div>
  );
}
