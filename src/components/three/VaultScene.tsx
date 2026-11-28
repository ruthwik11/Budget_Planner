import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Environment, Float, Lightformer, MeshTransmissionMaterial, Sparkles } from '@react-three/drei';
import { Bloom, ChromaticAberration, EffectComposer, Noise, Vignette } from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import { SceneCanvas } from './SceneCanvas';
import { useStage } from './Stage';
import { MOONSTONE, VANILLA, useThemeTokens } from './useThemeTokens';

/**
 * "The Vault": a hero coin stamped with the Cadence wave, a vortex of instanced coins,
 * a glass ring refracting it all, procedural studio lighting (no HDRI download) and a
 * film-grade post stack (bloom, chromatic aberration, grain, vignette).
 *
 *   variant="vault"  login hero: coin + vortex, camera follows the pointer, click flips the coin
 *   variant="storm"  Wrapped intro: no hero, coins rain through the frame
 */

// The brand wave, sampled from the logo path (M7.5 20.5 c2.6 0 3.4-9 6-9 s3.4 9 6 9 2.6-5 5-5) in a 32×32 box.
function waveCurve(scale = 1) {
  const bez = (p0: number[], p1: number[], p2: number[], p3: number[]) =>
    new THREE.CubicBezierCurve3(...[p0, p1, p2, p3].map(([x, y]) => new THREE.Vector3(((x - 16) / 16) * scale, (-(y - 16) / 16) * scale, 0)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]);
  const path = new THREE.CurvePath<THREE.Vector3>();
  path.add(bez([7.5, 20.5], [10.1, 20.5], [10.9, 11.5], [13.5, 11.5]));
  path.add(bez([13.5, 11.5], [16.1, 11.5], [16.9, 20.5], [19.5, 20.5]));
  path.add(bez([19.5, 20.5], [22.1, 20.5], [22.1, 15.5], [24.5, 15.5]));
  return path;
}

function HeroCoin() {
  const group = useRef<THREE.Group>(null);
  const spin = useRef({ v: 0, extra: 0 });
  const tube = useMemo(() => new THREE.TubeGeometry(waveCurve(1.05), 160, 0.075, 16, false), []);

  useFrame((state, dt) => {
    const g = group.current;
    if (!g) return;
    const s = spin.current;
    s.v = THREE.MathUtils.damp(s.v, 0, 2.2, dt);
    s.extra += s.v * dt;
    g.rotation.y = Math.sin(state.clock.elapsedTime * 0.45) * 0.55 + s.extra + state.pointer.x * 0.35;
    g.rotation.x = -state.pointer.y * 0.25;
  });

  return (
    <Float speed={1.6} rotationIntensity={0.25} floatIntensity={0.9}>
      <group
        ref={group}
        onClick={(e) => {
          e.stopPropagation();
          spin.current.v += 16;
        }}
        onPointerOver={() => (document.body.style.cursor = 'pointer')}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        {/* body */}
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[1.6, 1.6, 0.26, 96, 1]} />
          <meshPhysicalMaterial color={VANILLA} metalness={0.92} roughness={0.3} clearcoat={1} clearcoatRoughness={0.2} />
        </mesh>
        {/* milled rim */}
        <mesh>
          <torusGeometry args={[1.6, 0.085, 24, 128]} />
          <meshPhysicalMaterial color="#f3d27a" metalness={1} roughness={0.3} />
        </mesh>
        <mesh>
          <torusGeometry args={[1.32, 0.022, 12, 128]} />
          <meshStandardMaterial color={MOONSTONE} metalness={0.9} roughness={0.25} />
        </mesh>
        {/* embossed wave on both faces */}
        <mesh geometry={tube} position={[0, 0, 0.14]}>
          <meshStandardMaterial color={MOONSTONE} metalness={0.85} roughness={0.2} emissive={MOONSTONE} emissiveIntensity={0.35} />
        </mesh>
        <mesh geometry={tube} position={[0, 0, -0.14]} rotation={[0, Math.PI, 0]}>
          <meshStandardMaterial color={MOONSTONE} metalness={0.85} roughness={0.2} emissive={MOONSTONE} emissiveIntensity={0.35} />
        </mesh>
      </group>
    </Float>
  );
}

function CoinField({ count, mode }: { count: number; mode: 'vortex' | 'storm' }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const seeds = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        angle: Math.random() * Math.PI * 2,
        radius: mode === 'vortex' ? 2.5 + Math.random() * 3.2 : (Math.random() - 0.5) * 16,
        y: (Math.random() - 0.5) * (mode === 'vortex' ? 5.5 : 14),
        z: mode === 'storm' ? -Math.random() * 8 : 0,
        speed: 0.12 + Math.random() * 0.25,
        tumble: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(2),
        scale: 0.55 + Math.random() * 0.75,
        moon: i % 4 === 0,
      })),
    [count, mode],
  );

  // tint: mostly vanilla gold, every fourth coin moonstone
  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const gold = new THREE.Color(VANILLA);
    const moon = new THREE.Color(MOONSTONE);
    seeds.forEach((s, i) => m.setColorAt(i, s.moon ? moon : gold));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [seeds]);

  useFrame((state, dt) => {
    const m = mesh.current;
    if (!m) return;
    const t = state.clock.elapsedTime;
    seeds.forEach((s, i) => {
      if (mode === 'vortex') {
        s.angle += (s.speed / Math.max(1, s.radius * 0.4)) * dt * 2;
        dummy.position.set(Math.cos(s.angle) * s.radius, s.y + Math.sin(t * 0.6 + i) * 0.25, Math.sin(s.angle) * s.radius * 0.55 - 1.6);
      } else {
        s.y -= s.speed * dt * 9;
        if (s.y < -8) s.y = 8;
        dummy.position.set(s.radius + Math.sin(t * 0.5 + i) * 0.4, s.y, s.z);
      }
      dummy.rotation.set(t * s.tumble.x, t * s.tumble.y, t * s.tumble.z);
      dummy.scale.setScalar(s.scale);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, count]} frustumCulled={false}>
      <cylinderGeometry args={[0.24, 0.24, 0.045, 32]} />
      <meshStandardMaterial metalness={1} roughness={0.28} />
    </instancedMesh>
  );
}

function GlassRing() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((s) => {
    if (!ref.current) return;
    ref.current.rotation.x = 1.15 + Math.sin(s.clock.elapsedTime * 0.3) * 0.12;
    ref.current.rotation.z = s.clock.elapsedTime * 0.18;
  });
  return (
    <mesh ref={ref} position={[0, 0, -0.2]}>
      <torusGeometry args={[2.35, 0.22, 48, 160]} />
      <MeshTransmissionMaterial samples={4} resolution={256} thickness={0.5} roughness={0.05} chromaticAberration={0.6} anisotropicBlur={0.2} ior={1.35} distortion={0.3} distortionScale={0.4} temporalDistortion={0.1} backside={false} color="#ffffff" />
    </mesh>
  );
}

const CA_OFFSET = new THREE.Vector2(0.0007, 0.0009);

function Rig({ strength = 1 }: { strength?: number }) {
  const { camera } = useThree();
  useFrame((state, dt) => {
    camera.position.x = THREE.MathUtils.damp(camera.position.x, state.pointer.x * 1.1 * strength, 2.5, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, state.pointer.y * 0.7 * strength, 2.5, dt);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

function Studio() {
  return (
    <Environment resolution={256} frames={1}>
      <Lightformer form="rect" intensity={4} color={VANILLA} position={[0, 4, -6]} scale={[12, 3, 1]} />
      <Lightformer form="rect" intensity={2.5} color={MOONSTONE} position={[-6, 0, 2]} rotation={[0, Math.PI / 2, 0]} scale={[10, 6, 1]} />
      <Lightformer form="rect" intensity={2} color="#ffffff" position={[6, 1, 3]} rotation={[0, -Math.PI / 2, 0]} scale={[8, 4, 1]} />
      <Lightformer form="ring" intensity={3} color={VANILLA} position={[0, -3, 5]} scale={4} />
      {/* key light behind the camera: the coin's flat faces mirror it, so they read as polished gold */}
      <Lightformer form="rect" intensity={3} color="#ffe39a" position={[0, 1, 10]} scale={[14, 8, 1]} />
      <Lightformer form="rect" intensity={1.2} color="#ffffff" position={[3, 3, 9]} rotation={[0, 0, 0.6]} scale={[2, 10, 1]} />
    </Environment>
  );
}

export default function VaultScene({ variant = 'vault' }: { variant?: 'vault' | 'storm' }) {
  const t = useThemeTokens();
  const { coarse } = useStage();
  const bg = variant === 'vault' ? t.bandDeep : '#0b2a32';
  return (
    <SceneCanvas camera={{ position: [0, 0, 9], fov: 34 }} gl={{ alpha: false, antialias: false }}>
      <color attach="background" args={[bg]} />
      <fog attach="fog" args={[bg, 9, 20]} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[3, 4, 5]} intensity={1.4} color={VANILLA} />
      <Studio />
      {variant === 'vault' && (
        <group position={[0, 0.85, 0]} scale={0.74}>
          <HeroCoin />
          {!coarse && <GlassRing />}
        </group>
      )}
      <CoinField count={variant === 'vault' ? (coarse ? 60 : 130) : coarse ? 70 : 160} mode={variant === 'vault' ? 'vortex' : 'storm'} />
      <Sparkles count={coarse ? 40 : 90} scale={[12, 8, 6]} size={2.2} speed={0.35} color={VANILLA} opacity={0.7} />
      <Rig strength={variant === 'vault' ? 1 : 0.5} />
      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={0.62} luminanceSmoothing={0.2} intensity={0.85} />
        <ChromaticAberration offset={CA_OFFSET} radialModulation modulationOffset={0.35} blendFunction={BlendFunction.NORMAL} />
        <Noise premultiply opacity={0.32} blendFunction={BlendFunction.SOFT_LIGHT} />
        <Vignette eskil={false} offset={0.22} darkness={0.62} />
      </EffectComposer>
    </SceneCanvas>
  );
}
