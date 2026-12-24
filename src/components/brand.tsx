/* eslint-disable @next/next/no-img-element */
/** The asani.io logo (public/brand/asani-logo.png, 640×220, transparent). */
const RATIO = 640 / 220;

export function Logo({ height = 34, className = "" }: { height?: number; className?: string }) {
  return <img src="/brand/asani-logo.png" alt="asani.io" width={Math.round(height * RATIO)} height={height} className={className} />;
}
