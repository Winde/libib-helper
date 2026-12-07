import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  BlurMask,
  Canvas,
  ImageShader,
  Path,
  Skia,
  Vertices,
  useImage,
} from '@shopify/react-native-skia';
import type { CollectionItem } from '../collection';
import type { BoxPrim, GameBay, Point } from './gameBoxMesh';

type Props = {
  scene: GameBay;
  items: CollectionItem[];
  onOpen: (item: CollectionItem) => void;
};

type PrimGroup = { owner: string; prims: BoxPrim[] };

function makePath(points: Point[], close: boolean) {
  return Skia.Path.Polygon(points, close);
}

function Primitive({ prim, image }: { prim: BoxPrim; image: ReturnType<typeof useImage> }) {
  if (prim.kind === 'softShadow') {
    return (
      <Path path={makePath(prim.points, true)} color={prim.color}>
        <BlurMask blur={prim.blur} style="normal" />
      </Path>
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

function PlainLayer({ prims }: { prims: BoxPrim[] }) {
  return (
    <>
      {prims.map((prim, index) => (
        <Primitive key={index} prim={prim} image={null} />
      ))}
    </>
  );
}

function CoverLayer({ prims, item }: { prims: BoxPrim[]; item?: CollectionItem }) {
  const image = useImage(item?.coverUrl ?? null);
  return (
    <>
      {prims.map((prim, index) => (
        <Primitive key={index} prim={prim} image={image} />
      ))}
    </>
  );
}

/** Split the painter-ordered prims into contiguous per-box chunks. */
function groupPrims(prims: BoxPrim[]): PrimGroup[] {
  const groups: PrimGroup[] = [];
  for (const prim of prims) {
    const owner = prim.owner ?? '';
    const last = groups[groups.length - 1];
    if (last && last.owner === owner) last.prims.push(prim);
    else groups.push({ owner, prims: [prim] });
  }
  return groups;
}

/**
 * One Skia canvas for a whole game bay. Boxes share a camera, so they must be
 * painted into the same canvas; each box only needs its own cover image.
 * Touch targets are the projected boxes, far to near, so the nearest box wins
 * where two silhouettes overlap.
 */
export function SkiaGameBay({ scene, items, onOpen }: Props) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const groups = groupPrims(scene.prims);

  return (
    <View style={{ width: scene.width, height: scene.height }}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Canvas style={{ width: scene.width, height: scene.height }}>
          {groups.map((group, index) => {
            const item = byId.get(group.owner);
            const needsImage = group.prims.some((prim) => prim.kind === 'textured');
            const key = `${group.owner}:${index}`;
            return needsImage ? (
              <CoverLayer key={key} prims={group.prims} item={item} />
            ) : (
              <PlainLayer key={key} prims={group.prims} />
            );
          })}
        </Canvas>
      </View>
      {scene.hits.map((hit, index) => {
        const item = byId.get(hit.id);
        if (!item) return null;
        return (
          <Pressable
            key={hit.id}
            onPress={() => onOpen(item)}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            style={({ pressed }) => [
              styles.hit,
              {
                left: hit.x,
                top: hit.y,
                width: hit.width,
                height: hit.height,
                // Far to near: the nearest box wins an overlap.
                zIndex: index + 1,
              },
              pressed && styles.hitPressed,
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  hit: {
    position: 'absolute',
    borderRadius: 4,
  },
  hitPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
  },
});
