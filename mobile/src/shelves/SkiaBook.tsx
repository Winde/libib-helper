import React, { useEffect, useMemo, useRef } from 'react';
import {
  Canvas,
  ImageShader,
  Oval,
  Path,
  RadialGradient,
  Skia,
  Vertices,
  useImage,
  vec,
} from '@shopify/react-native-skia';
import type { CollectionItem } from '../collection';
import { buildBook, type Point, type Prim } from './bookMesh';

type Props = {
  item: CollectionItem;
  width: number;
  /** Cached aspect so the first frame already has the right height. */
  aspect?: number;
  spineColor?: string;
  onAspect?: (aspect: number) => void;
};

function makePath(points: Point[], close: boolean) {
  return Skia.Path.Polygon(points, close);
}

function Primitive({ prim, image }: { prim: Prim; image: ReturnType<typeof useImage> }) {
  if (prim.kind === 'shadow') {
    return (
      <Oval
        x={prim.cx - prim.rx}
        y={prim.cy - prim.ry}
        width={prim.rx * 2}
        height={prim.ry * 2}
      >
        <RadialGradient
          c={vec(prim.cx, prim.cy)}
          r={prim.rx}
          colors={[`rgba(0,0,0,${prim.opacity})`, 'rgba(0,0,0,0)']}
          positions={[0, 1]}
          origin={vec(prim.cx, prim.cy)}
          transform={[{ scaleY: prim.ry / prim.rx }]}
        />
      </Oval>
    );
  }
  if (prim.kind === 'fill') {
    return <Path path={makePath(prim.points, true)} style="fill" color={prim.color} />;
  }
  if (prim.kind === 'line') {
    return (
      <Path
        path={makePath(prim.points, false)}
        style="stroke"
        strokeWidth={prim.width}
        strokeCap="round"
        color={prim.color}
      />
    );
  }
  if (prim.kind === 'mesh') {
    return (
      <Vertices
        vertices={prim.positions}
        colors={prim.colors}
        indices={prim.indices}
        mode="triangles"
      />
    );
  }
  if (!image) {
    return <Path path={makePath(prim.positions, true)} style="fill" color={prim.color} />;
  }
  return (
    <Vertices
      vertices={prim.positions}
      textures={prim.uvs.map(([u, v]) => ({ x: u * image.width(), y: v * image.height() }))}
      indices={prim.indices}
      mode="triangles"
    >
      <ImageShader
        image={image}
        x={0}
        y={0}
        width={image.width()}
        height={image.height()}
        fit="fill"
      />
    </Vertices>
  );
}

/**
 * A true one-camera hardcover: the front cover is a perspective-mapped jacket,
 * the spine is a shaded half-cylinder, and the boards overhang a recessed page
 * block. Geometry lives in `bookMesh.ts` so the mockup lab draws the same book.
 */
export function SkiaBook({ item, width, aspect: fallbackAspect, spineColor, onAspect }: Props) {
  const image = useImage(item.coverUrl ?? null);
  const measured = image && image.height() > 0 ? image.width() / image.height() : undefined;
  const reported = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!measured || reported.current === measured) return;
    reported.current = measured;
    onAspect?.(measured);
  }, [measured, onAspect]);

  const aspect = measured ?? fallbackAspect;
  const model = useMemo(
    () => buildBook({ width, aspect, spineColor }),
    [width, aspect, spineColor],
  );

  return (
    <Canvas style={{ width: model.width, height: model.height }}>
      {model.prims.map((prim, index) => (
        <Primitive key={index} prim={prim} image={image} />
      ))}
    </Canvas>
  );
}
