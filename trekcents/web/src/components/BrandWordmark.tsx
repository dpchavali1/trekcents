export function BrandWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={compact ? 'brand-wordmark compact' : 'brand-wordmark'} aria-label="MoniSplit">
      <span className="brand-wordmark-moni">Moni</span><span className="brand-wordmark-split">Split</span>
    </span>
  );
}
