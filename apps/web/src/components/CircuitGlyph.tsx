// The lower wire forms the horizontal diameter of the controlled-X target.
export function CircuitGlyph({ compact = false }: { compact?: boolean }) {
  const x = compact ? 12 : 85;
  const control = compact ? 6 : 14;
  const target = compact ? 17 : 40;
  const radius = compact ? 4.5 : 9;
  return (
    <>
      {compact ? (
        <path d="M2 6h20M2 17h20" />
      ) : (
        <>
          <path d="M3 14h29m24 0h69M3 40h122" />
          <rect x="32" y="2" width="24" height="24" rx="3" />
          <path d="M40 8v12m8-12v12m-8-6h8" />
        </>
      )}
      <circle cx={x} cy={control} r={compact ? 2.4 : 4} fill="currentColor" stroke="none" />
      <line x1={x} y1={control} x2={x} y2={target + radius} strokeLinecap="butt" />
      <circle cx={x} cy={target} r={radius} />
    </>
  );
}
