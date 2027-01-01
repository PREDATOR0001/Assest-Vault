"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { RotateCw, Sparkles } from "lucide-react";

type MoneyKind = "note-500" | "note-200" | "note-100" | "coin" | "symbol";

interface RainItem {
  id: number;
  kind: MoneyKind;
  leftPct: number;
  delayS: number;
  durationS: number;
  swayPx: number;
  rotZStart: number;
  rotZEnd: number;
  rotXEnd: number;
  rotYEnd: number;
  scale: number;
}

const NOTE_PALETTES: Record<
  "note-500" | "note-200" | "note-100",
  { bg: string; border: string; accent: string; ink: string; label: string }
> = {
  "note-500": {
    bg: "linear-gradient(135deg, #DDE6DE 0%, #C6D5C8 55%, #DCE4DD 100%)",
    border: "#8EA492",
    accent: "#55715B",
    ink: "#263B2A",
    label: "₹500",
  },
  "note-200": {
    bg: "linear-gradient(135deg, #F6E4C5 0%, #EBCFA0 55%, #F4DFBC 100%)",
    border: "#C9A15E",
    accent: "#9C6E25",
    ink: "#593B0E",
    label: "₹200",
  },
  "note-100": {
    bg: "linear-gradient(135deg, #E5E1EE 0%, #CFC8E0 55%, #E3DFEC 100%)",
    border: "#9B91B5",
    accent: "#655885",
    ink: "#32284A",
    label: "₹100",
  },
};

function buildRoundedBar(
  THREE: typeof import("three"),
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/**
 * Constructs a complete, clean 3D extruded Indian Rupee (₹) group
 * from pure mathematical curves — zero external fonts or CDN fetches.
 */
function buildRupeeGroup(
  THREE: typeof import("three"),
  material: import("three").Material,
  scale = 1,
) {
  const extrudeSettings: import("three").ExtrudeGeometryOptions = {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.026,
    bevelSegments: 5,
    curveSegments: 28,
  };

  const group = new THREE.Group();

  // 1. Top bar (shirorekha)
  group.add(
    new THREE.Mesh(
      new THREE.ExtrudeGeometry(
        buildRoundedBar(THREE, -0.62, 0.72, 1.24, 0.18, 0.055),
        extrudeSettings,
      ),
      material,
    ),
  );

  // 2. Middle bar
  group.add(
    new THREE.Mesh(
      new THREE.ExtrudeGeometry(
        buildRoundedBar(THREE, -0.62, 0.29, 1.24, 0.165, 0.05),
        extrudeSettings,
      ),
      material,
    ),
  );

  // 3. Curved Devanagari bowl
  const bowl = new THREE.Shape();
  bowl.moveTo(-0.18, 0.74);
  bowl.lineTo(0.06, 0.74);
  bowl.bezierCurveTo(0.32, 0.74, 0.44, 0.56, 0.44, 0.32);
  bowl.bezierCurveTo(0.44, -0.02, 0.16, -0.20, -0.24, -0.20);
  bowl.lineTo(-0.56, -0.20);
  bowl.quadraticCurveTo(-0.62, -0.20, -0.62, -0.14);
  bowl.lineTo(-0.62, -0.06);
  bowl.quadraticCurveTo(-0.62, 0.00, -0.56, 0.00);
  bowl.lineTo(-0.26, 0.00);
  bowl.bezierCurveTo(0.04, 0.00, 0.22, 0.12, 0.22, 0.32);
  bowl.bezierCurveTo(0.22, 0.50, 0.10, 0.58, -0.14, 0.58);
  bowl.lineTo(-0.18, 0.58);
  bowl.closePath();
  group.add(new THREE.Mesh(new THREE.ExtrudeGeometry(bowl, extrudeSettings), material));

  // 4. Sweeping diagonal leg
  const leg = new THREE.Shape();
  leg.moveTo(-0.57, -0.06);
  leg.lineTo(-0.27, -0.06);
  leg.bezierCurveTo(-0.08, -0.34, 0.19, -0.64, 0.46, -0.89);
  leg.quadraticCurveTo(0.50, -0.93, 0.43, -0.93);
  leg.lineTo(0.19, -0.93);
  leg.quadraticCurveTo(0.14, -0.93, 0.10, -0.88);
  leg.bezierCurveTo(-0.14, -0.62, -0.39, -0.32, -0.59, -0.13);
  leg.quadraticCurveTo(-0.62, -0.10, -0.57, -0.06);
  leg.closePath();
  group.add(new THREE.Mesh(new THREE.ExtrudeGeometry(leg, extrudeSettings), material));

  // 5. Center optically around origin
  const box = new THREE.Box3().setFromObject(group);
  const center = new THREE.Vector3();
  box.getCenter(center);
  for (const child of group.children) {
    child.position.sub(center);
  }
  group.scale.setScalar(scale);
  return group;
}

function createSoftShadowTexture(THREE: typeof import("three")) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.06,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, "rgba(20, 21, 24, 0.22)");
    grad.addColorStop(0.55, "rgba(180, 131, 46, 0.09)");
    grad.addColorStop(1, "rgba(20, 21, 24, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(canvas);
}

/** Stylized banknote visual (illustrative only, non-realistic design). */
function StylizedNote({ kind }: { kind: "note-500" | "note-200" | "note-100" }) {
  const p = NOTE_PALETTES[kind];
  return (
    <div
      style={{
        width: 78,
        height: 36,
        background: p.bg,
        borderColor: p.border,
      }}
      className="relative flex items-center justify-between overflow-hidden rounded-[4px] border px-1.5 shadow-[0_6px_16px_rgba(15,17,21,0.22)]"
    >
      <div
        className="pointer-events-none absolute inset-[2px] rounded-[2px] border border-dashed opacity-45"
        style={{ borderColor: p.accent }}
      />
      <span
        className="relative z-10 text-[9px] font-bold tracking-tight"
        style={{ color: p.ink }}
      >
        {p.label}
      </span>
      <span
        className="relative z-10 flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-bold opacity-85"
        style={{ borderColor: p.accent, color: p.ink }}
      >
        ₹
      </span>
      <span
        className="relative z-10 text-[7px] font-semibold uppercase tracking-widest opacity-65"
        style={{ color: p.ink }}
      >
        AV
      </span>
    </div>
  );
}

/** Embossed gold coin visual. */
function GoldCoinDisc() {
  return (
    <div
      style={{
        width: 28,
        height: 28,
        background: "radial-gradient(circle at 32% 28%, #FFF0B8 0%, #DFB44F 44%, #9A6B1C 100%)",
        borderColor: "#8A5E16",
      }}
      className="flex items-center justify-center rounded-full border shadow-[0_5px_12px_rgba(15,17,21,0.28)]"
    >
      <span className="flex h-[20px] w-[20px] items-center justify-center rounded-full border border-[#FFF4C8]/70 font-display text-[12px] font-bold leading-none text-[#5E3E0B]">
        ₹
      </span>
    </div>
  );
}

/**
 * Interactive, freely rotatable 3D extruded burnished gold ₹ centerpiece.
 * Every click spins the 3D symbol and drops a fresh, non-destructive rain wave
 * of stylized cash notes, embossed gold coins, and glinting ₹ symbols straight
 * from above the viewport down past the bottom edge before fading out.
 */
export function Rupee3D({ className = "" }: { className?: string }) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const spinImpulseRef = React.useRef<(() => void) | null>(null);
  const idCounterRef = React.useRef(1);
  const [mounted, setMounted] = React.useState(false);
  const [fallback, setFallback] = React.useState(false);
  const [svgTilt, setSvgTilt] = React.useState({ x: 8, y: -14 });
  const [rainItems, setRainItems] = React.useState<RainItem[]>([]);
  const [clickCount, setClickCount] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);
  const dragSvgRef = React.useRef<{ active: boolean; x: number; y: number; moved: number }>({
    active: false,
    x: 0,
    y: 0,
    moved: 0,
  });

  React.useEffect(() => {
    setMounted(true);
  }, []);

  /** Stacks a fresh full-viewport money rain wave on every click. */
  const triggerRainWave = React.useCallback(() => {
    setClickCount((c) => c + 1);
    spinImpulseRef.current?.();

    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const isMobile = typeof window !== "undefined" && window.innerWidth < 640;
    const count = reduced ? 8 : isMobile ? 14 : 22;
    const cap = isMobile ? 90 : 180;
    const kinds: MoneyKind[] = [
      "note-500",
      "coin",
      "note-200",
      "coin",
      "symbol",
      "note-100",
      "coin",
      "note-500",
      "symbol",
    ];

    const wave: RainItem[] = Array.from({ length: count }, (_, idx) => {
      const id = idCounterRef.current++;
      const kind = kinds[(id + idx) % kinds.length];
      const isNote = kind.startsWith("note-");
      const baseScale = isMobile ? 0.72 : 0.92;
      return {
        id,
        kind,
        leftPct: 3 + Math.random() * 90,
        delayS: Math.random() * 0.65,
        durationS: isNote ? 2.4 + Math.random() * 0.95 : 1.9 + Math.random() * 0.8,
        swayPx: Math.round((Math.random() - 0.5) * (isNote ? (isMobile ? 75 : 130) : isMobile ? 35 : 60)),
        rotZStart: Math.round((Math.random() - 0.5) * 45),
        rotZEnd: Math.round((Math.random() > 0.5 ? 1 : -1) * (120 + Math.random() * 260)),
        rotXEnd: Math.round((Math.random() > 0.5 ? 1 : -1) * (isNote ? 540 : 720)),
        rotYEnd: Math.round((Math.random() > 0.5 ? 1 : -1) * (isNote ? 360 : 540)),
        scale: isNote ? baseScale + Math.random() * 0.22 : baseScale + Math.random() * 0.25,
      };
    });

    const waveIds = new Set(wave.map((w) => w.id));
    setRainItems((prev) => {
      const combined = [...prev, ...wave];
      return combined.length > cap ? combined.slice(combined.length - cap) : combined;
    });

    // Cleanly remove only this wave after its longest item has finished falling
    const maxMs = Math.max(...wave.map((w) => (w.delayS + w.durationS) * 1000)) + 200;
    window.setTimeout(() => {
      setRainItems((prev) => prev.filter((item) => !waveIds.has(item.id)));
    }, maxMs);
  }, []);

  React.useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let disposed = false;
    let cleanup: (() => void) | undefined;

    (async () => {
      try {
        const THREE = await import("three");
        const { RoomEnvironment } = await import(
          "three/examples/jsm/environments/RoomEnvironment.js"
        );
        if (disposed || !container) return;

        const reduced =
          typeof window !== "undefined" &&
          window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

        const width = Math.max(260, container.clientWidth || 380);
        const height = Math.max(280, container.clientHeight || 380);

        const renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: "high-performance",
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "100%";
        renderer.domElement.style.display = "block";
        renderer.domElement.style.outline = "none";
        renderer.domElement.style.border = "none";
        renderer.domElement.setAttribute("aria-hidden", "true");
        container.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const pmrem = new THREE.PMREMGenerator(renderer);
        const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environment = envTex;

        const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 60);
        camera.position.set(0, 0.15, 5.2);

        const keyLight = new THREE.DirectionalLight(0xfff5dc, 2.2);
        keyLight.position.set(4, 5, 6);
        scene.add(keyLight);

        const fillLight = new THREE.DirectionalLight(0xdce6f5, 0.9);
        fillLight.position.set(-5, 2, 4);
        scene.add(fillLight);

        const rimLight = new THREE.DirectionalLight(0xf6cf76, 1.8);
        rimLight.position.set(-2, -3, -5);
        scene.add(rimLight);

        scene.add(new THREE.AmbientLight(0xffffff, 0.35));

        const goldMaterial = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0xd2a03c),
          metalness: 0.96,
          roughness: 0.17,
          clearcoat: 0.45,
          clearcoatRoughness: 0.14,
          reflectivity: 1.0,
        });

        const rupee = buildRupeeGroup(THREE, goldMaterial, 1.04);
        rupee.rotation.set(0.08, -0.28, 0);
        scene.add(rupee);

        const shadowTex = createSoftShadowTexture(THREE);
        const shadowPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(2.6, 1.15),
          new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
        );
        shadowPlane.rotation.x = -Math.PI / 2;
        shadowPlane.position.y = -1.55;
        scene.add(shadowPlane);

        let targetRotX = 0.08;
        let targetRotY = -0.28;
        let velX = 0;
        let velY = 0;
        let isDragging = false;
        let lastX = 0;
        let lastY = 0;
        let downX = 0;
        let downY = 0;
        let idleTime = 0;
        let lastDragAt = 0;

        spinImpulseRef.current = () => {
          velY += 0.24;
          velX -= 0.03;
          lastDragAt = performance.now();
        };

        const onPointerDown = (e: PointerEvent) => {
          isDragging = true;
          setDragging(true);
          lastX = e.clientX;
          lastY = e.clientY;
          downX = e.clientX;
          downY = e.clientY;
          lastDragAt = performance.now();
          velX = 0;
          velY = 0;
        };

        const onPointerMove = (e: PointerEvent) => {
          if (!isDragging) return;
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          lastX = e.clientX;
          lastY = e.clientY;
          lastDragAt = performance.now();
          targetRotY += dx * 0.011;
          targetRotX = Math.max(-0.95, Math.min(0.95, targetRotX + dy * 0.008));
          velY = dx * 0.009;
          velX = dy * 0.006;
        };

        const onPointerUp = (e: PointerEvent) => {
          if (!isDragging) return;
          isDragging = false;
          setDragging(false);
          const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
          if (dist < 8) {
            triggerRainWave();
          }
        };

        const canvas = renderer.domElement;
        canvas.addEventListener("pointerdown", onPointerDown);
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerUp);

        const resizeObserver = new ResizeObserver(() => {
          if (!container || disposed) return;
          const w = Math.max(240, container.clientWidth || 380);
          const h = Math.max(260, container.clientHeight || 380);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        });
        resizeObserver.observe(container);

        let raf = 0;
        let prev = performance.now();
        let inViewport = true;
        let tabVisible = !document.hidden;

        const loop = (now: number) => {
          if (disposed || !inViewport || !tabVisible) {
            raf = 0;
            return;
          }
          const dt = Math.min(0.05, (now - prev) / 1000);
          prev = now;
          idleTime += dt;

          if (!isDragging) {
            targetRotY += velY;
            targetRotX = Math.max(-0.95, Math.min(0.95, targetRotX + velX));
            velY *= 0.94;
            velX *= 0.92;

            if (!reduced && now - lastDragAt > 1800 && Math.abs(velY) < 0.002) {
              targetRotY += dt * 0.28;
            }
          }

          rupee.rotation.y += (targetRotY - rupee.rotation.y) * 0.16;
          rupee.rotation.x += (targetRotX - rupee.rotation.x) * 0.16;

          const bobY = reduced ? 0 : Math.sin(idleTime * 1.45) * 0.08;
          rupee.position.y = bobY;
          const shadowScale = 1 - bobY * 0.35;
          shadowPlane.scale.set(shadowScale, shadowScale, 1);

          renderer.render(scene, camera);
          raf = window.requestAnimationFrame(loop);
        };

        const ensureLoop = () => {
          if (!disposed && !raf && inViewport && tabVisible) {
            prev = performance.now();
            raf = window.requestAnimationFrame(loop);
          }
        };

        const io = new IntersectionObserver(
          ([entry]) => {
            inViewport = Boolean(entry?.isIntersecting);
            if (inViewport) ensureLoop();
          },
          { threshold: 0.02 },
        );
        io.observe(container);

        const onVis = () => {
          tabVisible = !document.hidden;
          if (tabVisible) ensureLoop();
        };
        document.addEventListener("visibilitychange", onVis);

        raf = window.requestAnimationFrame(loop);

        cleanup = () => {
          if (raf) window.cancelAnimationFrame(raf);
          io.disconnect();
          document.removeEventListener("visibilitychange", onVis);
          resizeObserver.disconnect();
          canvas.removeEventListener("pointerdown", onPointerDown);
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerup", onPointerUp);
          envTex.dispose();
          pmrem.dispose();
          shadowTex.dispose();
          goldMaterial.dispose();
          renderer.dispose();
          if (canvas.parentElement === container) {
            container.removeChild(canvas);
          }
        };
      } catch {
        if (!disposed) setFallback(true);
      }
    })();

    return () => {
      disposed = true;
      spinImpulseRef.current = null;
      cleanup?.();
    };
  }, [triggerRainWave]);

  return (
    <div className={`relative select-none ${className}`}>
      {/* Soft ambient burnished-gold studio glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-6 rounded-full bg-[radial-gradient(circle,_rgba(223,190,125,0.34)_0%,_rgba(245,236,218,0.45)_42%,_transparent_74%)] blur-2xl"
      />

      {fallback ? (
        <div
          role="button"
          tabIndex={0}
          aria-label="Interactive gold Rupee emblem. Drag to rotate or click to rain cash notes and gold coins."
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              triggerRainWave();
            }
          }}
          onPointerDown={(e) => {
            dragSvgRef.current = { active: true, x: e.clientX, y: e.clientY, moved: 0 };
            setDragging(true);
          }}
          onPointerMove={(e) => {
            if (!dragSvgRef.current.active) return;
            const dx = e.clientX - dragSvgRef.current.x;
            const dy = e.clientY - dragSvgRef.current.y;
            dragSvgRef.current.x = e.clientX;
            dragSvgRef.current.y = e.clientY;
            dragSvgRef.current.moved += Math.hypot(dx, dy);
            setSvgTilt((t) => ({
              x: Math.max(-35, Math.min(35, t.x - dy * 0.35)),
              y: t.y + dx * 0.45,
            }));
          }}
          onPointerUp={() => {
            const wasClick = dragSvgRef.current.active && dragSvgRef.current.moved < 8;
            dragSvgRef.current.active = false;
            setDragging(false);
            if (wasClick) triggerRainWave();
          }}
          onPointerLeave={() => {
            dragSvgRef.current.active = false;
            setDragging(false);
          }}
          className="peer relative flex h-[320px] w-full cursor-grab items-center justify-center overflow-hidden outline-none focus:outline-none focus-visible:outline-none [-webkit-tap-highlight-color:transparent] sm:h-[380px]"
          style={{ perspective: "900px" }}
        >
          <div
            style={{
              transform: `rotateX(${svgTilt.x}deg) rotateY(${svgTilt.y}deg)`,
              transformStyle: "preserve-3d",
              transition: dragging ? "none" : "transform 0.25s ease-out",
            }}
            className="relative font-display text-[220px] leading-none sm:text-[260px]"
          >
            <span
              className="absolute inset-0 select-none text-[#75501B]"
              style={{ transform: "translateZ(-14px)" }}
              aria-hidden="true"
            >
              ₹
            </span>
            <span className="relative block bg-gradient-to-br from-[#F7E3A8] via-[#CFA14D] to-[#8C611B] bg-clip-text text-transparent drop-shadow-[0_18px_28px_rgba(20,21,24,0.22)]">
              ₹
            </span>
          </div>
        </div>
      ) : (
        <div
          ref={hostRef}
          role="button"
          tabIndex={0}
          aria-label="Interactive 3D gold Rupee symbol. Drag to rotate or click repeatedly to rain cash notes and gold coins."
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              triggerRainWave();
            }
          }}
          className={`peer relative h-[300px] w-full touch-pan-y outline-none focus:outline-none focus-visible:outline-none [-webkit-tap-highlight-color:transparent] sm:h-[380px] ${
            dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
        />
      )}

      {/* Subtle interaction pill hint (receives subtle pill ring on keyboard Tab focus, never a square box) */}
      <div className="pointer-events-none relative z-10 -mt-3 flex items-center justify-center peer-focus-visible:[&>span]:ring-2 peer-focus-visible:[&>span]:ring-[#B4832E]/60 peer-focus-visible:[&>span]:ring-offset-2">
        <span className="inline-flex items-center gap-2 rounded-full border border-[#E6DFD0] bg-white/90 px-3.5 py-1.5 text-[11px] font-medium text-[#5F6268] shadow-[0_6px_18px_-10px_rgba(20,21,24,0.2)] backdrop-blur-sm">
          <RotateCw className="h-3 w-3 text-[#B4832E]" aria-hidden="true" />
          Drag to rotate · Click to rain cash &amp; coins
          <Sparkles className="h-3 w-3 text-[#B4832E]" aria-hidden="true" />
          {clickCount > 0 ? <span className="sr-only">{clickCount} rain waves triggered</span> : null}
        </span>
      </div>

      {/* Full-viewport stacking rain overlay (drops cleanly from above top edge & disappears) */}
      {mounted && rainItems.length > 0
        ? createPortal(
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-[70] overflow-hidden"
              style={{ perspective: "1000px" }}
            >
              {rainItems.map((item) => (
                <div
                  key={item.id}
                  className="av-money-drop absolute -top-20"
                  style={
                    {
                      left: `${item.leftPct}%`,
                      animationDuration: `${item.durationS}s`,
                      animationDelay: `${item.delayS}s`,
                      "--av-sway": `${item.swayPx}px`,
                      "--av-rz-start": `${item.rotZStart}deg`,
                      "--av-rz-end": `${item.rotZEnd}deg`,
                      "--av-rx-end": `${item.rotXEnd}deg`,
                      "--av-ry-end": `${item.rotYEnd}deg`,
                      "--av-scale": `${item.scale}`,
                    } as React.CSSProperties
                  }
                >
                  {item.kind === "coin" ? (
                    <GoldCoinDisc />
                  ) : item.kind === "symbol" ? (
                    <span className="block font-display text-[26px] font-bold leading-none text-[#CFA14D] drop-shadow-[0_4px_10px_rgba(20,21,24,0.25)]">
                      ₹
                    </span>
                  ) : (
                    <StylizedNote kind={item.kind} />
                  )}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}

      <style jsx global>{`
        @keyframes avMoneyRain {
          0% {
            transform: translate3d(0, -10vh, 0) rotateZ(var(--av-rz-start, 0deg)) rotateX(0deg) rotateY(0deg) scale(var(--av-scale, 1));
            opacity: 0;
          }
          8% {
            opacity: 1;
          }
          50% {
            transform: translate3d(calc(var(--av-sway, 40px) * 0.6), 58dvh, 0) rotateZ(calc(var(--av-rz-end, 160deg) * 0.5)) rotateX(calc(var(--av-rx-end, 360deg) * 0.5)) rotateY(calc(var(--av-ry-end, 180deg) * 0.5)) scale(var(--av-scale, 1));
            opacity: 1;
          }
          84% {
            opacity: 0.9;
          }
          100% {
            transform: translate3d(var(--av-sway, 40px), 120dvh, 0) rotateZ(var(--av-rz-end, 160deg)) rotateX(var(--av-rx-end, 360deg)) rotateY(var(--av-ry-end, 180deg)) scale(var(--av-scale, 1));
            opacity: 0;
          }
        }
        .av-money-drop {
          opacity: 0;
          will-change: transform, opacity;
          animation-name: avMoneyRain;
          animation-timing-function: linear;
          animation-fill-mode: forwards;
        }
      `}</style>
    </div>
  );
}
