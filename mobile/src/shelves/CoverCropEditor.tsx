import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CoverCrop } from '../coverAnalysis';
import { room } from './look';
import { styles } from './styles';
import {
  clampCrop,
  moveCrop,
  resizeCrop,
  type CropHandle,
} from './coverCrop';

const FULL_CROP: CoverCrop = { x: 0, y: 0, width: 1, height: 1 };

type CropResponders = Record<CropHandle, ReturnType<typeof PanResponder.create>>;

function aspectOf(crop: CoverCrop, image: { width: number; height: number } | null): number {
  if (!image || image.height === 0) return 1;
  return (crop.width * image.width) / (crop.height * image.height);
}

export function CoverCropEditor({
  uri,
  title,
  initialCrop,
  busy,
  onCancel,
  onApply,
}: {
  uri: string;
  title: string;
  initialCrop?: CoverCrop;
  busy?: boolean;
  onCancel: () => void;
  onApply: (crop: CoverCrop, aspect: number) => void;
}) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [image, setImage] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [crop, setCrop] = useState<CoverCrop>(() =>
    clampCrop(initialCrop ?? FULL_CROP),
  );
  const [responders, setResponders] = useState<CropResponders | null>(null);
  // Gesture callbacks read the rendered size and the last reported drag offset
  // from refs so they never need to be rebuilt between renders.
  const lastDelta = useRef({ x: 0, y: 0 });

  useEffect(() => {
    let active = true;
    Image.getSize(
      uri,
      (width, height) => {
        if (!active) return;
        if (width < 2 || height < 2) {
          setError('That image could not be measured.');
          return;
        }
        setImage({ width, height });
      },
      () => {
        if (active) setError('That image could not be opened.');
      },
    );
    return () => {
      active = false;
    };
  }, [uri]);

  const stageWidth = Math.min(window.width - 40, 360);
  const stageHeight = Math.min(window.height * 0.48, 420);
  const display = useMemo(() => {
    if (!image) return null;
    const scale = Math.min(stageWidth / image.width, stageHeight / image.height);
    return { width: image.width * scale, height: image.height * scale };
  }, [image, stageHeight, stageWidth]);
  const displayRef = useRef(display);

  useEffect(() => {
    displayRef.current = display;
  }, [display]);

  useEffect(() => {
    // Built once: a PanResponder recreated mid-drag forgets how far the touch
    // has travelled, so the rectangle would barely follow the finger.
    const make = (handle: CropHandle) =>
      PanResponder.create({
        // Claim the touch on contact. The box only answers `start`, never
        // `move`, so it cannot steal an in-flight corner drag from its handles.
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          lastDelta.current = { x: 0, y: 0 };
        },
        onPanResponderMove: (_event, gesture) => {
          const size = displayRef.current;
          if (!size) return;
          // Apply only the movement since the previous event, so a re-render
          // never loses the distance already dragged.
          const dx = (gesture.dx - lastDelta.current.x) / size.width;
          const dy = (gesture.dy - lastDelta.current.y) / size.height;
          lastDelta.current = { x: gesture.dx, y: gesture.dy };
          setCrop((previous) =>
            handle === 'move'
              ? moveCrop(previous, dx, dy)
              : resizeCrop(previous, handle, dx, dy),
          );
        },
      });
    setResponders({
      move: make('move'),
      nw: make('nw'),
      ne: make('ne'),
      sw: make('sw'),
      se: make('se'),
    });
  }, []);

  const reset = () => setCrop(FULL_CROP);
  const apply = () => onApply(clampCrop(crop), aspectOf(crop, image));

  const cropLeft = display ? crop.x * display.width : 0;
  const cropTop = display ? crop.y * display.height : 0;
  const cropWidth = display ? crop.width * display.width : 0;
  const cropHeight = display ? crop.height * display.height : 0;

  return (
    <Modal visible animationType="slide" onRequestClose={onCancel}>
      <View style={styles.coverCropScreen}>
        <LinearGradient
          colors={[room.top, room.middle, room.bottom]}
          style={styles.coverPickerBackdrop}
          pointerEvents="none"
        />
        <View style={[styles.coverCropHeader, { paddingTop: insets.top + 10 }]}>
          <Pressable
            onPress={onCancel}
            accessibilityRole="button"
            accessibilityLabel="Cancel cropping"
            style={({ pressed }) => [styles.coverCropCancel, pressed && styles.pressed]}
          >
            <Text style={styles.coverCropCancelText}>Cancel</Text>
          </Pressable>
          <View style={styles.coverPickerHeading}>
            <Text style={styles.coverPickerKicker}>CROP COVER</Text>
            <Text style={styles.coverPickerTitle} numberOfLines={2}>
              {title}
            </Text>
          </View>
        </View>

        <View style={styles.coverCropStage}>
          {display && image ? (
            <View style={{ width: display.width, height: display.height }}>
              <Image
                source={{ uri }}
                style={{ width: display.width, height: display.height }}
                resizeMode="contain"
              />
              <View
                pointerEvents="none"
                style={[
                  styles.coverCropShade,
                  { left: 0, right: 0, top: 0, height: cropTop },
                ]}
              />
              <View
                pointerEvents="none"
                style={[
                  styles.coverCropShade,
                  {
                    left: 0,
                    right: 0,
                    top: cropTop + cropHeight,
                    height: Math.max(0, display.height - cropTop - cropHeight),
                  },
                ]}
              />
              <View
                pointerEvents="none"
                style={[
                  styles.coverCropShade,
                  { left: 0, top: cropTop, width: cropLeft, height: cropHeight },
                ]}
              />
              <View
                pointerEvents="none"
                style={[
                  styles.coverCropShade,
                  {
                    left: cropLeft + cropWidth,
                    top: cropTop,
                    width: Math.max(0, display.width - cropLeft - cropWidth),
                    height: cropHeight,
                  },
                ]}
              />
              <View
                {...(responders?.move.panHandlers ?? {})}
                accessibilityLabel="Move crop rectangle"
                style={[
                  styles.coverCropRect,
                  { left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight },
                ]}
              >
                {(
                  [
                    ['nw', styles.coverCropHandleNw, 'Crop top left'],
                    ['ne', styles.coverCropHandleNe, 'Crop top right'],
                    ['sw', styles.coverCropHandleSw, 'Crop bottom left'],
                    ['se', styles.coverCropHandleSe, 'Crop bottom right'],
                  ] as [Exclude<CropHandle, 'move'>, object, string][]
                ).map(([handle, placement, label]) => (
                  <View
                    key={handle}
                    {...(responders?.[handle].panHandlers ?? {})}
                    accessibilityRole="adjustable"
                    accessibilityLabel={label}
                    style={[styles.coverCropHandle, placement]}
                  />
                ))}
              </View>
            </View>
          ) : (
            <View style={styles.coverCropLoading}>
              {error ? (
                <Text style={styles.coverPickerError}>{error}</Text>
              ) : (
                <ActivityIndicator color={room.brass} size="large" />
              )}
            </View>
          )}
        </View>

        <Text style={styles.coverCropHint}>
          Drag the box or a corner to keep only the front cover. The crop is applied to the
          original image, not to the preview.
        </Text>

        <View style={[styles.coverCropActions, { paddingBottom: insets.bottom + 18 }]}>
          <Pressable
            onPress={reset}
            disabled={busy || !display}
            accessibilityRole="button"
            accessibilityLabel="Use the full image"
            testID="cover-crop-reset"
            style={({ pressed }) => [
              styles.coverPickerButton,
              (busy || !display) && styles.coverPickerButtonDisabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.coverPickerButtonText}>Full image</Text>
          </Pressable>
          <Pressable
            onPress={apply}
            disabled={busy || !display}
            accessibilityRole="button"
            accessibilityLabel="Apply crop"
            testID="cover-crop-apply"
            style={({ pressed }) => [
              styles.coverPickerSubmit,
              styles.coverCropApply,
              (busy || !display) && styles.coverPickerButtonDisabled,
              pressed && styles.pressed,
            ]}
          >
            {busy ? (
              <ActivityIndicator color={room.brassInk} />
            ) : (
              <Text style={styles.coverPickerSubmitText}>Apply crop</Text>
            )}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
