import { useRef, useState } from "react";
import { type MotionValue, useMotionValueEvent } from "framer-motion";
// Match the encoder's frame rate and keep the playhead inside the last frame.
// Only issue one seek at a time. A slow decoder can go directly to the latest
// position on seeked instead of replaying stale intermediate requests.
const fps = 60;
const poster = "/media/dial.webp";
export function Lock({
  progress,
  still,
}: {
  progress: MotionValue<number>;
  still: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [unavailable, fail] = useState(false);
  function seek() {
    const video = ref.current;
    if (
      !video ||
      video.seeking ||
      video.readyState < 1 ||
      !(video.duration > 0) ||
      !Number.isFinite(video.duration)
    )
      return;
    const end = Math.max(0, Math.round(video.duration * fps) - 1);
    const frame = Math.round(end * Math.min(1, Math.max(0, progress.get())));
    // Seek just inside each frame to avoid floating point rounding at a boundary.
    const time = frame ? (frame + 0.25) / fps : 0;
    if (Math.abs(video.currentTime - time) > 0.5 / fps)
      video.currentTime = time;
  }
  useMotionValueEvent(progress, "change", seek);
  return (
    <div className="object" aria-hidden="true">
      {still || unavailable ? (
        <img
          className="dial"
          src={poster}
          width="960"
          height="960"
          fetchPriority="high"
          alt=""
        />
      ) : (
        <video
          className="dial"
          ref={ref}
          width="960"
          height="960"
          muted
          playsInline
          disablePictureInPicture
          preload="auto"
          poster={poster}
          onLoadedData={seek}
          onSeeked={seek}
          onError={() => fail(true)}
          src="/media/mechanism.mp4"
        />
      )}
    </div>
  );
}
