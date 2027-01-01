import { useEffect, useRef } from 'react';
import { motion, useMotionValue, useSpring, useTransform, useReducedMotion } from 'framer-motion';
import './cinema.css';

interface CinemaStageProps {
  imageSrc: string;
  imageAlt: string;
  videoSrc?: string;
  className?: string;
  intensity?: 'hero' | 'ambient' | 'portal';
  priority?: boolean;
  objectPosition?: string;
  interactive?: boolean;
}

interface Mote {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
  speed: number;
}

/**
 * Self-hosted cinematic architectural stage:
 * - Optional native looping <video> layered cleanly over the poster image.
 * - GPU-composited slow Ken Burns dolly & pan motion.
 * - Soft feathered radial volumetric light washes (zero hard edges, zero scanlines).
 * - Delicate depth-layered drifting atmospheric dust motes with soft halos.
 * - Spring-damped pointer parallax on desktop.
 */
export function CinemaStage({
  imageSrc,
  imageAlt,
  videoSrc,
  className,
  intensity = 'hero',
  priority = false,
  objectPosition = '50% 48%',
  interactive = true,
}: CinemaStageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();

  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, { stiffness: 65, damping: 26 });
  const sy = useSpring(my, { stiffness: 65, damping: 26 });
  const tx = useTransform(sx, [-0.5, 0.5], interactive && !reduce ? [12, -12] : [0, 0]);
  const ty = useTransform(sy, [-0.5, 0.5], interactive && !reduce ? [8, -8] : [0, 0]);

  useEffect(() => {
    if (!interactive || reduce) return;
    const host = rootRef.current?.parentElement ?? rootRef.current;
    if (!host) return;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      mx.set((e.clientX - rect.left) / rect.width - 0.5);
      my.set((e.clientY - rect.top) / rect.height - 0.5);
    };
    const onLeave = () => {
      mx.set(0);
      my.set(0);
    };
    host.addEventListener('pointermove', onMove, { passive: true });
    host.addEventListener('pointerleave', onLeave, { passive: true });
    return () => {
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
    };
  }, [interactive, reduce, mx, my]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = rootRef.current;
    if (!canvas || !host) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let visible = true;
    let w = 0;
    let h = 0;

    const moteCount = intensity === 'hero' ? 32 : intensity === 'portal' ? 18 : 14;
    const motes: Mote[] = Array.from({ length: moteCount }, (_, i) => ({
      x: ((i * 73 + 11) % 100) / 100,
      y: ((i * 41 + 19) % 100) / 100,
      r: 0.7 + ((i * 19) % 10) * 0.19,
      vx: (0.0025 + ((i * 7) % 10) * 0.0006) * (i % 3 === 0 ? -1 : 1),
      vy: -(0.0028 + ((i * 11) % 10) * 0.0008),
      alpha: 0.14 + ((i * 13) % 10) * 0.032,
      phase: i * 1.37,
      speed: 0.45 + ((i * 17) % 10) * 0.07,
    }));

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const nextW = Math.max(1, Math.min(2560, Math.round(rect.width)));
      const nextH = Math.max(1, Math.min(1800, Math.round(rect.height)));
      if (Math.abs(nextW - w) < 2 && Math.abs(nextH - h) < 2) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = nextW;
      h = nextH;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (tSec: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      // Soft feathered warm champagne volumetric wash (no hard edges)
      const cxA = w * ((intensity === 'portal' ? 0.52 : 0.64) + Math.sin(tSec * 0.14) * 0.06);
      const cyA = h * (0.28 + Math.cos(tSec * 0.11) * 0.04);
      const radA = Math.max(w, h) * 0.54;
      const strengthA = intensity === 'hero' ? 0.12 : intensity === 'portal' ? 0.095 : 0.06;
      const gA = ctx.createRadialGradient(cxA, cyA, 0, cxA, cyA, radA);
      gA.addColorStop(0, `rgba(238, 214, 162, ${strengthA})`);
      gA.addColorStop(0.38, `rgba(201, 169, 110, ${strengthA * 0.42})`);
      gA.addColorStop(0.75, `rgba(160, 128, 76, ${strengthA * 0.08})`);
      gA.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = gA;
      ctx.fillRect(0, 0, w, h);

      // Subtle breathing cool slate-sapphire atmospheric counter-glow
      const cxB = w * (0.24 + Math.cos(tSec * 0.09 + 1.2) * 0.05);
      const cyB = h * (0.64 + Math.sin(tSec * 0.08) * 0.04);
      const radB = Math.max(w, h) * 0.48;
      const gB = ctx.createRadialGradient(cxB, cyB, 0, cxB, cyB, radB);
      gB.addColorStop(0, 'rgba(107, 155, 255, 0.055)');
      gB.addColorStop(0.55, 'rgba(107, 155, 255, 0.015)');
      gB.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = gB;
      ctx.fillRect(0, 0, w, h);

      // Delicate dust motes with soft glowing halos
      for (const m of motes) {
        const px = ((((m.x + m.vx * tSec) % 1) + 1) % 1) * w;
        const py = ((((m.y + m.vy * tSec) % 1) + 1) % 1) * h;
        const pulse = 0.45 + 0.55 * Math.sin(tSec * m.speed + m.phase);
        const a = m.alpha * pulse * (intensity === 'ambient' ? 0.6 : 1);
        const halo = ctx.createRadialGradient(px, py, 0, px, py, m.r * 3.4);
        halo.addColorStop(0, `rgba(244, 232, 200, ${a.toFixed(3)})`);
        halo.addColorStop(0.35, `rgba(220, 190, 132, ${(a * 0.45).toFixed(3)})`);
        halo.addColorStop(1, 'rgba(220, 190, 132, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(px, py, m.r * 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    if (reduce) {
      drawFrame(2.2);
      return () => ro.disconnect();
    }

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 },
    );
    io.observe(host);

    const start = performance.now();
    const loop = (now: number) => {
      if (visible && !document.hidden) {
        drawFrame((now - start) / 1000);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [intensity, reduce]);

  return (
    <div
      ref={rootRef}
      className={className ? `cinema-stage ${className}` : 'cinema-stage'}
      data-intensity={intensity}
      aria-hidden="true"
    >
      <motion.div className="cinema-media" style={{ x: tx, y: ty }}>
        <img
          src={imageSrc}
          alt={imageAlt}
          className="cinema-img"
          style={{ objectPosition }}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding={priority ? 'sync' : 'async'}
        />
        {videoSrc && !reduce && (
          <video
            className="cinema-video"
            src={videoSrc}
            poster={imageSrc}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
          />
        )}
      </motion.div>
      <canvas ref={canvasRef} className="cinema-canvas" />
      <div className="cinema-vignette" />
    </div>
  );
}
