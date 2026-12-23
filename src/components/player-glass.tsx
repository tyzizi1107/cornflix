"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Retenir une petite image du lecteur : pendant un changement de flux, le
 * navigateur peut remplacer momentanément la surface vidéo par du noir.
 * L'aperçu reste en mémoire uniquement, et n'est jamais exporté.
 */
export function capturePlayerFrame(video: HTMLVideoElement | null, frameRef: RefObject<HTMLCanvasElement | null>) {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || video.seeking) return;
  const width = Math.min(360, video.videoWidth);
  const height = Math.max(1, Math.round(video.videoHeight * width / video.videoWidth));
  const frame = frameRef.current?.width === width && frameRef.current.height === height
    ? frameRef.current
    : document.createElement("canvas");
  if (frame.width !== width || frame.height !== height) {
    frame.width = width;
    frame.height = height;
  }
  try {
    const context = frame.getContext("2d");
    if (!context) return;
    context.drawImage(video, 0, 0, width, height);
    frameRef.current = frame;
  } catch {
    // Si le navigateur ne peut pas composer la vidéo, garder l'image précédente
    // et l'effet backdrop-filter en solution de repli.
  }
}

function paintGlass(panel: HTMLElement, canvas: HTMLCanvasElement, video: HTMLVideoElement, frame: HTMLCanvasElement) {
  const panelBox = panel.getBoundingClientRect();
  const videoBox = video.getBoundingClientRect();
  if (!panelBox.width || !panelBox.height || !videoBox.width || !videoBox.height) return;
  const width = Math.ceil(panelBox.width / 2);
  const height = Math.ceil(panelBox.height / 2);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d");
  if (!context) return;
  const fit = getComputedStyle(video).objectFit;
  const scale = fit === "cover"
    ? Math.max(videoBox.width / frame.width, videoBox.height / frame.height)
    : Math.min(videoBox.width / frame.width, videoBox.height / frame.height);
  const videoWidth = fit === "fill" ? videoBox.width : frame.width * scale;
  const videoHeight = fit === "fill" ? videoBox.height : frame.height * scale;
  const x = videoBox.left - panelBox.left + (videoBox.width - videoWidth) / 2;
  const y = videoBox.top - panelBox.top + (videoBox.height - videoHeight) / 2;
  context.setTransform(width / panelBox.width, 0, 0, height / panelBox.height, 0, 0);
  context.fillStyle = "#141214";
  context.fillRect(0, 0, panelBox.width, panelBox.height);
  context.drawImage(frame, x, y, videoWidth, videoHeight);
  panel.dataset.glassReady = "true";
}

export function PlayerGlass({ panelRef, videoRef, glassFrameRef }: {
  panelRef: RefObject<HTMLElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  glassFrameRef: RefObject<HTMLCanvasElement | null>;
}) {
  const glassCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const panel = panelRef.current;
    const canvas = glassCanvasRef.current;
    if (!panel || !canvas) return;
    const update = () => {
      const video = videoRef.current;
      if (!video) return;
      capturePlayerFrame(video, glassFrameRef);
      const frame = glassFrameRef.current;
      if (frame) paintGlass(panel, canvas, video, frame);
    };
    update();
    // Seulement pendant l'ouverture du menu, à faible résolution.
    const interval = window.setInterval(update, 200);
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    resize?.observe(panel);
    return () => { window.clearInterval(interval); resize?.disconnect(); };
  }, [panelRef, videoRef, glassFrameRef]);

  return (
    <>
      <canvas ref={glassCanvasRef} className="player-settings-glass-frame" aria-hidden="true" />
      <div className="player-settings-glass-tint" aria-hidden="true" />
    </>
  );
}
