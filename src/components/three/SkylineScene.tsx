import { useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei';
import { SceneCanvas } from './SceneCanvas';
import { useStage } from './Stage';
import { VANILLA, useThemeTokens } from './useThemeTokens';

/**
 * Spending Skyline: categories × months as a 3D city. Each tower's height is that
 * category's spend in that month; towers rise in a staggered wave, glow on hover and
 * report their exact value. Orbit to inspect (rotation only, no zoom, so page scroll is
 * never hijacked; on touch screens it simply auto-rotates).
 */
export interface SkylineData {
  months: string[]; // labels
  rows: { name: string; color: string; values: number[]; labels: string[] }[];
}

const GAP = 1.15;

function Tower({ x, z, h, color, delay, label, onHover, active }: {
  x: number; z: number; h: number; color: string; delay: number; label: string; onHover: (l: string | null) => void; active: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  const born = useRef<number | null>(null);
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  useFrame((s, dt) => {
    const g = ref.current;
    if (!g) return;
    if (born.current === null) born.current = s.clock.elapsedTime;
    const t = Math.max(0, s.clock.elapsedTime - born.current - delay);
    const k = 1 - Math.pow(1 - Math.min(1, t / 1.1), 4); // easeOutQuart
    const target = Math.max(0.02, h * k);
    g.scale.y = THREE.MathUtils.damp(g.scale.y, target, 12, dt);
    g.position.y = g.scale.y / 2;
    if (mat.current) mat.current.emissiveIntensity = THREE.MathUtils.damp(mat.current.emissiveIntensity, active ? 0.55 : 0.04, 10, dt);
  });
  return (
    <group
      ref={ref}
      position={[x, 0, z]}
      scale={[1, 0.02, 1]}
      onPointerOver={(e) => {
        e.stopPropagation();
        onHover(label);
      }}
      onPointerOut={() => onHover(null)}
    >
      <RoundedBox args={[0.78, 1, 0.78]} radius={0.06} smoothness={3}>
        <meshStandardMaterial ref={mat} color={color} emissive={color} emissiveIntensity={0.04} metalness={0.15} roughness={0.38} />
      </RoundedBox>
    </group>
  );
}

/** Anchor points (world space) for the DOM label overlay: months along the front, categories down the side. */
function anchorsFor(data: SkylineData) {
  const cols = data.months.length;
  const rows = data.rows.length;
  const ox = ((cols - 1) * GAP) / 2;
  const oz = ((rows - 1) * GAP) / 2;
  return [
    ...data.months.map((_, ci) => new THREE.Vector3(ci * GAP - ox, 0, oz + 0.95)),
    ...data.rows.map((_, ri) => new THREE.Vector3(ox + 0.85, 0, ri * GAP - oz)),
  ];
}

/**
 * Projects label anchors to screen space every frame and writes CSS transforms straight to the
 * overlay elements: one DOM layer, no extra React roots (drei <Html> mounts a root per label).
 */
function Projector({ anchors, city, labels }: { anchors: THREE.Vector3[]; city: React.RefObject<THREE.Group | null>; labels: React.RefObject<(HTMLElement | null)[]> }) {
  const { camera, size } = useThree();
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const g = city.current;
    if (!g) return;
    g.updateWorldMatrix(true, false);
    anchors.forEach((a, i) => {
      const el = labels.current?.[i];
      if (!el) return;
      v.copy(a).applyMatrix4(g.matrixWorld).project(camera);
      const x = ((v.x + 1) / 2) * size.width;
      const y = ((1 - v.y) / 2) * size.height;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      el.style.opacity = v.z < 1 ? '1' : '0';
    });
  });
  return null;
}

function City({ data, onHover, hover, groupRef }: { data: SkylineData; onHover: (l: string | null) => void; hover: string | null; groupRef: React.RefObject<THREE.Group | null> }) {
  const t = useThemeTokens();
  const max = useMemo(() => Math.max(1, ...data.rows.flatMap((r) => r.values)), [data]);
  const cols = data.months.length;
  const rows = data.rows.length;
  const ox = ((cols - 1) * GAP) / 2;
  const oz = ((rows - 1) * GAP) / 2;

  return (
    <group ref={groupRef} position={[0, -1.6, 0]} scale={0.9}>
      {data.rows.map((r, ri) =>
        r.values.map((v, ci) => {
          const label = r.labels[ci];
          return (
            <Tower
              key={`${ri}-${ci}`}
              x={ci * GAP - ox}
              z={ri * GAP - oz}
              h={(v / max) * 3.4}
              color={r.color}
              delay={(ri + ci) * 0.06}
              label={label}
              active={hover === label}
              onHover={onHover}
            />
          );
        }),
      )}
      {/* plinth */}
      <mesh position={[0, -0.06, 0]}>
        <boxGeometry args={[cols * GAP + 0.6, 0.12, rows * GAP + 0.6]} />
        <meshStandardMaterial color={t.theme === 'dark' ? '#163138' : '#fff1c9'} roughness={0.9} />
      </mesh>
      <ContactShadows position={[0, 0.001, 0]} opacity={t.theme === 'dark' ? 0.6 : 0.35} scale={14} blur={2.4} far={4} />
    </group>
  );
}

function Spin({ children, enabled }: { children: React.ReactNode; enabled: boolean }) {
  const g = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (enabled && g.current) g.current.rotation.y += dt * 0.12;
  });
  return <group ref={g}>{children}</group>;
}

export default function SkylineScene({ data }: { data: SkylineData }) {
  const { coarse, reduced } = useStage();
  const [hover, setHover] = useState<string | null>(null);
  const city = useRef<THREE.Group>(null);
  const labels = useRef<(HTMLElement | null)[]>([]);
  const anchors = useMemo(() => anchorsFor(data), [data]);
  const cityEl = <City data={data} hover={hover} onHover={setHover} groupRef={city} />;
  return (
    <>
      <SceneCanvas camera={{ position: [9.5, 7.6, 11.5], fov: 30 }}>
        <ambientLight intensity={0.55} />
        <directionalLight position={[5, 9, 4]} intensity={1.3} color={VANILLA} />
        <Environment resolution={128} frames={1}>
          <Lightformer form="rect" intensity={2} position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[10, 10, 1]} />
          <Lightformer form="rect" intensity={1.2} color="#4c9db0" position={[-6, 2, 0]} rotation={[0, Math.PI / 2, 0]} scale={[8, 4, 1]} />
        </Environment>
        {coarse ? <Spin enabled={!reduced}>{cityEl}</Spin> : cityEl}
        <Projector anchors={anchors} city={city} labels={labels} />
        {/* OrbitControls sets touch-action:none on the canvas, so touch screens get a gentle spin instead */}
        {!coarse && (
          <OrbitControls enableZoom={false} enablePan={false} enableDamping autoRotate={!reduced} autoRotateSpeed={0.6} minPolarAngle={0.5} maxPolarAngle={1.25} target={[0, 0, 0]} />
        )}
      </SceneCanvas>
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {data.months.map((m, i) => (
          <span key={m} ref={(el) => { labels.current[i] = el; }} className="absolute left-0 top-0 whitespace-nowrap font-mono text-[10px] uppercase tracking-wider text-fg-3 opacity-0">
            {m}
          </span>
        ))}
        {data.rows.map((r, i) => (
          <span key={r.name} ref={(el) => { labels.current[data.months.length + i] = el; }} className="absolute left-0 top-0 flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[color-mix(in_oklab,var(--surface)_80%,transparent)] px-1.5 py-0.5 text-[11px] text-fg-2 opacity-0 backdrop-blur-sm">
            <span className="size-2 rounded-full" style={{ background: r.color }} />
            {r.name}
          </span>
        ))}
        {hover && (
          <div className="absolute left-1/2 top-3 -translate-x-1/2 whitespace-nowrap rounded-[10px] border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg shadow-md">{hover}</div>
        )}
      </div>
    </>
  );
}
