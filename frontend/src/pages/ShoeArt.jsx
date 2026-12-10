// Inline illustration so the landing page works without external images.
// Swap for <img src="/your-photo.jpg" /> whenever you have a real photo.
import React from "react";

export default function ShoeArt() {
  return (
    <div className="shoe-art-card">
      <svg
        viewBox="0 0 460 390"
        width="100%"
        height="100%"
        role="img"
        aria-label="Pacerly running shoe illustration"
        style={{ display: "block", borderRadius: "24px" }}
      >
        {/* Soft lavender card background */}
        <rect x="0" y="0" width="460" height="390" rx="24" fill="#ebe5ff" />

        {/* Decorative sun/circle in upper right */}
        <circle cx="352" cy="116" r="66" fill="#d7cdfc" />

        {/* Soft lavender ground wave */}
        <path
          d="M0 308 Q 115 282, 230 306 T 460 296 L 460 390 L 0 390 Z"
          fill="#d7cdfc"
        />

        {/* Running shoe tilted slightly upward */}
        <g transform="translate(68, 148) rotate(-8 165 75)">
          {/* Upper shoe silhouette */}
          <path
            d="M 22 18
               L 68 12
               C 96 42, 138 52, 198 54
               C 262 56, 304 68, 314 102
               L 314 114
               L 14 114
               C 10 82, 12 46, 22 18 Z"
            fill="#5e3be0"
          />

          {/* Heel accent curve */}
          <path
            d="M 32 24 C 28 54, 28 82, 33 106"
            stroke="#4827c4"
            strokeWidth="5"
            strokeLinecap="round"
            fill="none"
          />

          {/* Forefoot overlay line */}
          <path
            d="M 164 56 C 214 66, 258 70, 304 68"
            stroke="#9f8cf4"
            strokeWidth="6"
            strokeLinecap="round"
            fill="none"
          />

          {/* Three white laces */}
          <line
            x1="88"
            y1="30"
            x2="116"
            y2="46"
            stroke="#ffffff"
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          <line
            x1="108"
            y1="24"
            x2="136"
            y2="40"
            stroke="#ffffff"
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          <line
            x1="128"
            y1="19"
            x2="156"
            y2="35"
            stroke="#ffffff"
            strokeWidth="5.5"
            strokeLinecap="round"
          />

          {/* White midsole */}
          <path
            d="M 12 114
               L 316 114
               L 316 128
               C 316 140, 304 148, 288 148
               L 36 148
               C 20 148, 12 138, 12 126 Z"
            fill="#ffffff"
          />

          {/* Lavender midsole accent stripe */}
          <line
            x1="14"
            y1="117"
            x2="314"
            y2="117"
            stroke="#cbbef8"
            strokeWidth="4"
          />
        </g>
      </svg>
    </div>
  );
}