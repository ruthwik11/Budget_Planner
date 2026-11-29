import { useState, type ReactNode } from 'react';
import { Canvas, type CanvasProps } from '@react-three/fiber';
import { AdaptiveDpr, PerformanceMonitor } from '@react-three/drei';
import { useStage } from './Stage';

/**
 * Shared R3F canvas with the performance rules baked in:
 *  - DPR capped at 1.75 and lowered automatically if the frame rate declines
 *  - render loop stops when the stage is off-screen; reduced motion renders on demand only
 *  - transparent by default so scenes sit on the page's own surfaces
 */
export function SceneCanvas({ children, camera, ...rest }: { children: ReactNode } & Omit<CanvasProps, 'children'>) {
  const { visible, reduced, coarse } = useStage();
  const [dpr, setDpr] = useState(1.75);
  return (
    <Canvas
      {...rest}
      // Phones get one fixed resolution: switching DPR resizes the canvas, which flashes on mobile GPUs.
      dpr={coarse ? [1, 1.5] : [1, dpr]}
      frameloop={!visible ? 'never' : reduced ? 'demand' : 'always'}
      camera={camera ?? { position: [0, 0, 8], fov: 35 }}
      gl={{ alpha: true, antialias: true, powerPreference: 'high-performance', ...(rest.gl as object) }}
      style={{ position: 'absolute', inset: 0, ...rest.style }}
    >
      {!coarse && (
        <>
          <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(1.75)} flipflops={3} onFallback={() => setDpr(1)} />
          <AdaptiveDpr pixelated={false} />
        </>
      )}
      {children}
    </Canvas>
  );
}
