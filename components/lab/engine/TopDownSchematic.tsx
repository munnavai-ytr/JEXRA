'use client';

import { useEffect, useRef } from 'react';
import type { FrameState } from '@/lib/engine/timeline';

interface TopDownSchematicProps {
  frame: FrameState;
}

const VIEW_HALF_METERS = 6;

export function TopDownSchematic({ frame }: TopDownSchematicProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 280;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;
    const scale = (size / 2 - 14) / VIEW_HALF_METERS;

    const toCanvas = (x: number, z: number): [number, number] => [cx + x * scale, cy + z * scale];

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    // 1m grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let m = -VIEW_HALF_METERS; m <= VIEW_HALF_METERS; m += 1) {
      const [vx] = toCanvas(m, 0);
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx, size);
      ctx.stroke();

      const [, hz] = toCanvas(0, m);
      ctx.beginPath();
      ctx.moveTo(0, hz);
      ctx.lineTo(size, hz);
      ctx.stroke();
    }

    // Origin axes
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.25)';
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, size);
    ctx.moveTo(0, cy);
    ctx.lineTo(size, cy);
    ctx.stroke();

    // Nodes (x/z plane)
    for (const node of frame.nodes) {
      if (!node.visible) continue;
      if (node.module === 'ground') continue;
      const [nx, nz] = toCanvas(node.pos[0], node.pos[2]);

      if (node.module === 'light') {
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(nx, nz, 4.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const col = typeof node.props.color === 'string' ? node.props.color : '#38bdf8';
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(nx, nz, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Camera FOV cone
    const [camX, camZ] = toCanvas(frame.camera.pos[0], frame.camera.pos[2]);
    const [tgtX, tgtZ] = toCanvas(frame.camera.target[0], frame.camera.target[2]);
    const dirAngle = Math.atan2(tgtZ - camZ, tgtX - camX);
    const halfFovRad = ((frame.camera.fovDeg * 0.6) * Math.PI) / 360;
    const coneLen = 3.2 * scale;

    ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
    ctx.beginPath();
    ctx.moveTo(camX, camZ);
    ctx.arc(camX, camZ, coneLen, dirAngle - halfFovRad, dirAngle + halfFovRad);
    ctx.closePath();
    ctx.fill();

    // Line to target
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(camX, camZ);
    ctx.lineTo(tgtX, tgtZ);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target crosshair
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tgtX - 5, tgtZ);
    ctx.lineTo(tgtX + 5, tgtZ);
    ctx.moveTo(tgtX, tgtZ - 5);
    ctx.lineTo(tgtX, tgtZ + 5);
    ctx.stroke();

    // Camera marker
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(camX, camZ, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Scale label
    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText('Top-down X/Z (±6m)', 10, 16);
    ctx.fillText('Cam', Math.min(size - 26, Math.max(6, camX + 7)), Math.min(size - 6, Math.max(12, camZ + 3)));
  }, [frame]);

  return (
    <div className="flex justify-center">
      <canvas
        ref={canvasRef}
        className="w-full max-w-[280px] aspect-square rounded-2xl border border-[var(--jx-border)]"
        aria-label="Top-down X/Z schematic showing node positions, camera, and FOV cone"
      />
    </div>
  );
}
