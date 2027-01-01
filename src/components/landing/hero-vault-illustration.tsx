"use client";

import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { FINTECH_EASE } from "@/components/shared/motion";

/**
 * Minimal decorative vector illustration for the AssetVault hero.
 * Uses pure geometric shapes on white/soft-mint surfaces with fine emerald strokes.
 * Contains zero real, sample, or customer financial data.
 */
export function HeroVaultIllustration() {
  const reduced = useReducedMotion();

  return (
    <div
      className="relative mx-auto flex w-full max-w-[460px] items-center justify-center"
      aria-hidden="true"
    >
      {/* Subtle breathing emerald glow behind the white illustration canvas */}
      <motion.div
        animate={
          reduced
            ? undefined
            : { scale: [1, 1.07, 1], opacity: [0.55, 0.85, 0.55] }
        }
        transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
        className="pointer-events-none absolute inset-6 rounded-full bg-[radial-gradient(circle,_#D4EBDD_0%,_#E5F2EA_42%,_transparent_72%)] blur-2xl"
      />

      {/* Main SVG composition */}
      <motion.div
        animate={reduced ? undefined : { y: [0, -7, 0] }}
        transition={{ duration: 6.5, repeat: Infinity, ease: "easeInOut" }}
        className="relative w-full"
      >
        <svg
          viewBox="0 0 480 420"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="h-auto w-full drop-shadow-[0_18px_42px_rgba(16,71,53,0.08)]"
        >
          {/* Outer subtle halo rings */}
          <circle
            cx="240"
            cy="210"
            r="164"
            stroke="#E3EBE5"
            strokeWidth="1"
            strokeDasharray="4 6"
          />
          <circle cx="240" cy="210" r="134" stroke="#D4EBDD" strokeWidth="1" />

          {/* Connecting hairline arcs */}
          <path
            d="M116 112C152 94 186 92 212 104"
            stroke="#D4EBDD"
            strokeWidth="1.25"
            strokeDasharray="3 5"
          />
          <path
            d="M364 118C332 98 298 94 268 106"
            stroke="#D4EBDD"
            strokeWidth="1.25"
            strokeDasharray="3 5"
          />
          <path
            d="M356 306C324 328 286 332 258 318"
            stroke="#D4EBDD"
            strokeWidth="1.25"
            strokeDasharray="3 5"
          />
          <path
            d="M126 302C158 324 192 330 222 318"
            stroke="#D4EBDD"
            strokeWidth="1.25"
            strokeDasharray="3 5"
          />

          {/* Central abstract vault panel */}
          <rect
            x="156"
            y="116"
            width="168"
            height="188"
            rx="28"
            fill="#FFFFFF"
            stroke="#E3EBE5"
            strokeWidth="1.5"
          />
          <rect
            x="170"
            y="130"
            width="140"
            height="160"
            rx="20"
            fill="#FAFCFA"
            stroke="#D4EBDD"
            strokeWidth="1.25"
          />

          {/* Minimalist vault dial & shield center */}
          <circle
            cx="240"
            cy="210"
            r="46"
            fill="#F5FAF7"
            stroke="#176B50"
            strokeWidth="1.5"
          />
          <circle
            cx="240"
            cy="210"
            r="34"
            fill="#FFFFFF"
            stroke="#D4EBDD"
            strokeWidth="1.25"
            strokeDasharray="3 4"
          />
          {/* Abstract dial ticks */}
          <line x1="240" y1="158" x2="240" y2="167" stroke="#21845B" strokeWidth="1.75" strokeLinecap="round" />
          <line x1="240" y1="253" x2="240" y2="262" stroke="#21845B" strokeWidth="1.75" strokeLinecap="round" />
          <line x1="188" y1="210" x2="197" y2="210" stroke="#21845B" strokeWidth="1.75" strokeLinecap="round" />
          <line x1="283" y1="210" x2="292" y2="210" stroke="#21845B" strokeWidth="1.75" strokeLinecap="round" />

          {/* Clean central shield check motif */}
          <path
            d="M240 190L255 196V209C255 218.5 248.6 226.4 240 229C231.4 226.4 225 218.5 225 209V196L240 190Z"
            fill="#E5F2EA"
            stroke="#176B50"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M233.5 209.5L238 214L246.8 205"
            stroke="#176B50"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Subtle vault hinge bars */}
          <rect x="163" y="160" width="5" height="22" rx="2.5" fill="#D4EBDD" />
          <rect x="163" y="238" width="5" height="22" rx="2.5" fill="#D4EBDD" />

          {/* Top-left floating motif: Personal valuable (abstract diamond) */}
          <motion.g
            animate={reduced ? undefined : { y: [0, -5, 0] }}
            transition={{ duration: 5.2, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
          >
            <rect
              x="44"
              y="76"
              width="92"
              height="74"
              rx="18"
              fill="#FFFFFF"
              stroke="#E3EBE5"
              strokeWidth="1.5"
            />
            <rect x="58" y="90" width="32" height="32" rx="10" fill="#E5F2EA" />
            <path
              d="M74 97L81 105L74 115L67 105L74 97Z"
              fill="#FFFFFF"
              stroke="#21845B"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <line x1="99" y1="101" x2="122" y2="101" stroke="#D4EBDD" strokeWidth="3" strokeLinecap="round" />
            <line x1="99" y1="112" x2="115" y2="112" stroke="#E3EBE5" strokeWidth="3" strokeLinecap="round" />
            <line x1="58" y1="134" x2="118" y2="134" stroke="#F5FAF7" strokeWidth="3" strokeLinecap="round" />
          </motion.g>

          {/* Top-right floating motif: Document & record */}
          <motion.g
            animate={reduced ? undefined : { y: [0, 6, 0] }}
            transition={{ duration: 5.8, repeat: Infinity, ease: "easeInOut", delay: 0.9 }}
          >
            <rect
              x="342"
              y="82"
              width="96"
              height="80"
              rx="18"
              fill="#FFFFFF"
              stroke="#E3EBE5"
              strokeWidth="1.5"
            />
            <rect x="358" y="96" width="24" height="30" rx="5" fill="#F5FAF7" stroke="#21845B" strokeWidth="1.35" />
            <line x1="364" y1="105" x2="376" y2="105" stroke="#176B50" strokeWidth="1.35" strokeLinecap="round" />
            <line x1="364" y1="112" x2="374" y2="112" stroke="#A7D4BA" strokeWidth="1.35" strokeLinecap="round" />
            <line x1="364" y1="119" x2="372" y2="119" stroke="#D4EBDD" strokeWidth="1.35" strokeLinecap="round" />
            <circle cx="412" cy="107" r="9" fill="#E5F2EA" />
            <path d="M408.5 107L411 109.5L415.8 104.5" stroke="#176B50" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            <line x1="358" y1="142" x2="418" y2="142" stroke="#E3EBE5" strokeWidth="3" strokeLinecap="round" />
          </motion.g>

          {/* Bottom-left floating motif: Security seal ring */}
          <motion.g
            animate={reduced ? undefined : { y: [0, 5, 0] }}
            transition={{ duration: 6.1, repeat: Infinity, ease: "easeInOut", delay: 1.3 }}
          >
            <rect
              x="54"
              y="264"
              width="86"
              height="74"
              rx="18"
              fill="#FFFFFF"
              stroke="#E3EBE5"
              strokeWidth="1.5"
            />
            <circle cx="80" cy="296" r="13" fill="#F5FAF7" stroke="#21845B" strokeWidth="1.5" />
            <circle cx="80" cy="296" r="5" fill="#21845B" />
            <line x1="102" y1="291" x2="126" y2="291" stroke="#D4EBDD" strokeWidth="3" strokeLinecap="round" />
            <line x1="102" y1="302" x2="118" y2="302" stroke="#E3EBE5" strokeWidth="3" strokeLinecap="round" />
            <line x1="68" y1="322" x2="124" y2="322" stroke="#E5F2EA" strokeWidth="3" strokeLinecap="round" />
          </motion.g>

          {/* Bottom-right floating motif: Lending record bars */}
          <motion.g
            animate={reduced ? undefined : { y: [0, -6, 0] }}
            transition={{ duration: 5.5, repeat: Infinity, ease: "easeInOut", delay: 0.2 }}
          >
            <rect
              x="336"
              y="258"
              width="102"
              height="82"
              rx="18"
              fill="#FFFFFF"
              stroke="#E3EBE5"
              strokeWidth="1.5"
            />
            <rect x="354" y="294" width="12" height="26" rx="4" fill="#E5F2EA" />
            <rect x="372" y="282" width="12" height="38" rx="4" fill="#D4EBDD" />
            <rect x="390" y="288" width="12" height="32" rx="4" fill="#A7D4BA" />
            <rect x="408" y="274" width="12" height="46" rx="4" fill="#21845B" />
          </motion.g>

          {/* Tiny geometric accent dots */}
          <motion.circle
            cx="154"
            cy="88"
            r="3.5"
            fill="#21845B"
            animate={reduced ? undefined : { opacity: [0.4, 1, 0.4] }}
            transition={{ duration: 3.8, repeat: Infinity, ease: FINTECH_EASE }}
          />
          <motion.circle
            cx="330"
            cy="346"
            r="3.5"
            fill="#A7D4BA"
            animate={reduced ? undefined : { opacity: [0.5, 1, 0.5] }}
            transition={{ duration: 4.4, repeat: Infinity, ease: FINTECH_EASE, delay: 0.8 }}
          />
          <circle cx="318" cy="68" r="2.5" fill="#D4EBDD" />
          <circle cx="136" cy="356" r="2.5" fill="#D4EBDD" />
        </svg>
      </motion.div>
    </div>
  );
}
