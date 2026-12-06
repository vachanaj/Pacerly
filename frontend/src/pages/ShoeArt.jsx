// Inline illustration so the landing page works without external images.
// Swap for <img src="/your-photo.jpg" /> whenever you have a real photo.
export default function ShoeArt() {
  return (
    <svg viewBox="0 0 600 520" role="img" aria-label="Illustration of a running shoe" className="shoe-art">
      <rect width="600" height="520" fill="var(--purple-100)" />
      <circle cx="470" cy="140" r="90" fill="var(--purple-200)" />
      <path d="M0 430 Q150 380 300 420 T600 400 V520 H0Z" fill="var(--purple-300)" opacity=".5" />
      <g transform="translate(70 150) rotate(-8 230 120)">
        <path d="M20 190 C20 120 40 60 70 40 L130 40 C150 80 190 100 250 110 C330 120 440 130 450 190 L450 230 H20Z" fill="var(--purple-600)" />
        <path d="M20 215 H450 C455 245 440 262 410 262 H60 C32 262 18 245 20 215Z" fill="#fff" />
        <path d="M20 232 H450" stroke="var(--purple-300)" strokeWidth="6" />
        <path d="M150 60 L190 85 M175 48 L215 73 M200 40 L240 65" stroke="#fff" strokeWidth="9" strokeLinecap="round" />
        <path d="M250 110 C300 135 360 150 440 160" stroke="var(--purple-300)" strokeWidth="10" fill="none" strokeLinecap="round" />
        <path d="M70 40 C60 70 55 110 60 150" stroke="var(--purple-900)" strokeWidth="8" fill="none" strokeLinecap="round" opacity=".35" />
      </g>
    </svg>
  )
}
