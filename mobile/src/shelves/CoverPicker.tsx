import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { File, Paths } from 'expo-file-system';
import { LibibError, uploadCover, type CoverFile, type LibibSession } from '../libib';
import type { AdapterSettings, CoverCandidate } from '../adapters/types';
import type { CollectionItem } from '../collection';
import {
  chooseCoverFromReviews,
  cropCover,
  prepareLocalCover,
  reviewCoverCandidates,
  type CoverAnalysis,
  type CoverCandidateReview,
  type CoverCrop,
  type LocalCoverReview,
} from '../coverScore';
import { BackButton } from '../BackButton';
import { itemBarcode, itemCoverCandidates } from './coverCandidates';
import { CoverCropEditor } from './CoverCropEditor';
import { room } from './look';
import { styles } from './styles';

async function downloadRemoteCover(url: string): Promise<CoverFile | null> {
  try {
    const match = url.match(/\.(jpe?g|jfif|png|webp|gif)(?:\?|$)/i);
    const extension = (match?.[1] ?? 'jpg').toLowerCase();
    const safeExtension = extension === 'jfif' ? 'jpg' : extension;
    const name = `libib-cover-${Date.now()}.${safeExtension}`;
    const destination = new File(Paths.cache, name);
    await File.downloadFileAsync(url, destination);
    const type =
      safeExtension === 'webp'
        ? 'image/webp'
        : safeExtension === 'png'
          ? 'image/png'
          : safeExtension === 'gif'
            ? 'image/gif'
            : 'image/jpeg';
    return { uri: destination.uri, name, type };
  } catch {
    return null;
  }
}

function assetName(asset: ImagePicker.ImagePickerAsset): string {
  if (asset.fileName) return asset.fileName;
  const extension = asset.mimeType?.split('/')[1] ?? 'jpg';
  return `cover-${Date.now()}.${extension === 'jpeg' ? 'jpg' : extension}`;
}

export function CoverPicker({
  item,
  session,
  adapterIds,
  apiKeys,
  libraryTitle,
  onClose,
  onUploaded,
  onLogout,
}: {
  item: CollectionItem;
  session: LibibSession;
  adapterIds?: string[];
  apiKeys?: AdapterSettings;
  libraryTitle?: string;
  onClose: () => void;
  onUploaded: (coverUrl: string) => void;
  onLogout: () => void;
}) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [candidates, setCandidates] = useState<CoverCandidate[]>([]);
  const [reviews, setReviews] = useState<Record<string, CoverCandidateReview>>({});
  const [selectedUrl, setSelectedUrl] = useState<string | undefined>(item.coverUrl);
  const [local, setLocal] = useState<LocalCoverReview | null>(null);
  const [localSelected, setLocalSelected] = useState(false);
  const [searching, setSearching] = useState(true);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropEditor, setCropEditor] = useState<{
    uri: string;
    name: string;
    hasAlpha: boolean;
    initialCrop?: CoverCrop;
    fromLocal: boolean;
  } | null>(null);
  const [cropping, setCropping] = useState(false);
  const [override, setOverride] = useState<{
    cover: CoverFile;
    previewUrl: string;
    analysis: CoverAnalysis;
    sourceUri: string;
    name: string;
    hasAlpha: boolean;
    fromLocal: boolean;
    baseAnalysis?: CoverAnalysis;
  } | null>(null);
  const selectionTouched = useRef(false);
  const bestReview = useRef<CoverCandidateReview | null>(null);

  useEffect(() => {
    let active = true;

    bestReview.current = null;
    selectionTouched.current = false;

    itemCoverCandidates(item, {
      adapterIds,
      settings: apiKeys,
      libraryTitle,
      limit: 8,
    })
      .then((next) => {
        if (!active) return;
        setCandidates(next);
        setSearching(false);
        if (item.coverUrl && next.some((candidate) => candidate.url === item.coverUrl)) {
          setSelectedUrl(item.coverUrl);
        }
        if (!next.length) return;

        void reviewCoverCandidates(next, {
          defaultUrl: item.coverUrl,
          maxCandidates: 8,
          onReview: (review) => {
            if (!active) return;
            setReviews((current) => ({ ...current, [review.url]: review }));
            if (selectionTouched.current || item.coverUrl) return;
            if (!bestReview.current || review.score > bestReview.current.score) {
              bestReview.current = review;
              setSelectedUrl(review.url);
            }
          },
        })
          .then((completed) => {
            if (!active || selectionTouched.current) return;

            // Use the same quality decision as the automatic replacement:
            // it keeps a good current cover, but replaces a banner/placeholder
            // with the best real candidate. This is what makes "find covers"
            // land on a Goodreads cover even when the item currently has a
            // warning bar or a site placeholder.
            const choice = chooseCoverFromReviews(completed, {
              defaultUrl: item.coverUrl,
            });
            if (choice?.url) {
              if (choice.url !== item.coverUrl) setSelectedUrl(choice.url);
              return;
            }

            // If no candidate could be scored, keep the first raw URL
            // selectable instead of leaving the picker without a preview.
            if (!bestReview.current && !item.coverUrl && next[0]) {
              setSelectedUrl(next[0].url);
            }
          })
          .catch(() => {
            // The original URLs remain selectable even when scoring fails.
          });
      })
      .catch(() => {
        if (!active) return;
        setSearching(false);
        setSearchError('The adapters could not be reached right now.');
      });

    return () => {
      active = false;
    };
  }, [adapterIds, apiKeys, item, libraryTitle]);

  const knownIdentifier = useMemo(() => Boolean(itemBarcode(item)), [item]);
  const selectedReview =
    !localSelected && selectedUrl ? reviews[selectedUrl] : undefined;
  const basePreviewUrl = localSelected
    ? local?.previewUrl
    : selectedReview?.previewUrl ?? selectedUrl;
  const baseCover = localSelected ? local?.cover : selectedReview?.cover;
  const baseAnalysis = localSelected ? local?.analysis : selectedReview?.analysis;
  const previewUrl = override?.previewUrl ?? basePreviewUrl;
  const selectedCover = override?.cover ?? baseCover;
  const analysis = override?.analysis ?? baseAnalysis;

  const isGame = item.itemType === 'boardgame';
  const previewAspect = Math.max(
    0.45,
    Math.min(2.2, analysis?.aspect ?? (isGame ? 1 : 0.68)),
  );
  const maxPreviewWidth = Math.min(window.width - 64, 264);
  const maxPreviewHeight = Math.min(window.height * 0.44, 390);
  let previewWidth = maxPreviewWidth;
  let previewHeight = previewWidth / previewAspect;
  if (previewHeight > maxPreviewHeight) {
    previewHeight = maxPreviewHeight;
    previewWidth = previewHeight * previewAspect;
  }

  const prepareAsset = async (asset: ImagePicker.ImagePickerAsset) => {
    setPreparing(true);
    setError(null);
    try {
      const prepared = await prepareLocalCover(asset.uri, {
        fileSize: asset.fileSize,
        name: assetName(asset),
        type: asset.mimeType ?? undefined,
      });
      if (!prepared) {
        setError('That image could not be read. Try another one.');
        return;
      }
      selectionTouched.current = true;
      setOverride(null);
      setLocal(prepared);
      setLocalSelected(true);
    } finally {
      setPreparing(false);
    }
  };

  const openCropEditor = () => {
    setError(null);
    if (override) {
      setCropEditor({
        uri: override.sourceUri,
        name: override.name,
        hasAlpha: override.hasAlpha,
        initialCrop: override.analysis.crop,
        fromLocal: override.fromLocal,
      });
      return;
    }
    if (localSelected && local) {
      setCropEditor({
        uri: local.sourceUri,
        name: local.cover.name,
        hasAlpha: local.hasAlpha,
        initialCrop: local.analysis.crop,
        fromLocal: true,
      });
      return;
    }
    if (selectedReview?.sourceUri) {
      setCropEditor({
        uri: selectedReview.sourceUri,
        name: selectedReview.cover?.name ?? `libib-cover-${Date.now()}.jpg`,
        hasAlpha: selectedReview.hasAlpha ?? false,
        initialCrop: selectedReview.analysis.crop,
        fromLocal: false,
      });
      return;
    }
    if (previewUrl) {
      setCropEditor({
        uri: previewUrl,
        name: `libib-cover-${Date.now()}.jpg`,
        hasAlpha: false,
        initialCrop: analysis?.crop,
        fromLocal: localSelected,
      });
      return;
    }
    setError('Choose an image before cropping it.');
  };

  const applyCrop = async (crop: CoverCrop, aspect: number) => {
    if (!cropEditor || cropping) return;
    setCropping(true);
    setError(null);
    try {
      const cropped = await cropCover(cropEditor.uri, crop, {
        name: cropEditor.name,
        hasAlpha: cropEditor.hasAlpha,
      });
      if (!cropped) {
        setError('That crop could not be applied. Try a different image.');
        return;
      }
      const base =
        override?.baseAnalysis ??
        (cropEditor.fromLocal ? local?.analysis : selectedReview?.analysis);
      const next: CoverAnalysis = base
        ? { ...base, crop, aspect }
        : {
            score: 0,
            fullBleed: false,
            flat: false,
            transparent: false,
            width: 0,
            height: 0,
            background: [0, 0, 0],
            bbox: { x: 0, y: 0, width: 1, height: 1 },
            crop,
            fill: 1,
            straight: 1,
            cornerMin: 1,
            aspect,
            margins: { left: 0, right: 0, top: 0, bottom: 0 },
          };
      setOverride({
        cover: cropped,
        previewUrl: cropped.uri,
        analysis: next,
        sourceUri: cropEditor.uri,
        name: cropEditor.name,
        hasAlpha: cropEditor.hasAlpha,
        fromLocal: cropEditor.fromLocal,
        baseAnalysis: base,
      });
      setCropEditor(null);
    } finally {
      setCropping(false);
    }
  };

  const pickImage = async () => {
    setError(null);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setError('Photo library permission is needed to choose an image.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });
      if (!result.canceled && result.assets[0]) {
        await prepareAsset(result.assets[0]);
      }
    } catch (nextError) {
      setError(
        nextError instanceof Error ? nextError.message : 'Could not open the photo library.',
      );
    }
  };

  const takePhoto = async () => {
    setError(null);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError('Camera permission is needed to take a cover photo.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });
      if (!result.canceled && result.assets[0]) {
        await prepareAsset(result.assets[0]);
      }
    } catch (nextError) {
      setError(
        nextError instanceof Error ? nextError.message : 'Could not open the camera.',
      );
    }
  };

  const submitCover = async () => {
    if (uploading) return;
    const joinId = item.joinId ?? item.id;
    if (!joinId) {
      setError('This item has no Libib id, so its cover cannot be replaced.');
      return;
    }

    setUploading(true);
    setError(null);
    try {
      let cover = selectedCover;
      if (!cover && previewUrl) {
        if (/^https?:\/\//i.test(previewUrl)) {
          cover = (await downloadRemoteCover(previewUrl)) ?? undefined;
        } else {
          cover = {
            uri: previewUrl,
            name: `libib-cover-${Date.now()}.jpg`,
            type: 'image/jpeg',
          };
        }
      }
      if (!cover) {
        setError('Choose an image before replacing the cover.');
        return;
      }

      await uploadCover(session, joinId, cover);
      onUploaded(cover.uri);
    } catch (nextError) {
      if (nextError instanceof LibibError && nextError.outcome === 'logout') {
        onLogout();
        return;
      }
      setError(
        nextError instanceof Error ? nextError.message : 'The cover could not be uploaded.',
      );
    } finally {
      setUploading(false);
    }
  };

  const statusText = preparing
    ? 'Preparing your image and checking the crop…'
    : searching
      ? 'Looking through your adapters for this item…'
      : searchError
        ? searchError
        : override
          ? 'Manually cropped. Adjust it again any time.'
          : localSelected
            ? local
              ? 'Your image, auto-cropped to the cover.'
              : 'Your image is being prepared.'
            : selectedReview
              ? selectedReview.analysis.crop
                ? 'Auto-cropped to remove the padding.'
                : 'Already a clean rectangle. No crop needed.'
              : candidates.length
              ? 'Preparing a preview…'
              : knownIdentifier
                ? 'No adapter covers found. Add an image from your device.'
                : 'Libib has no ISBN or UPC for this item, so adapters cannot look one up.';

  const canUse = Boolean(selectedCover || previewUrl) && !uploading && !preparing;
  const candidateCount = candidates.length;
  const tileWidth = isGame ? 84 : 68;
  const tileHeight = isGame ? 84 : 96;

  return (
    <>
      <Modal visible={!cropEditor} animationType="slide" onRequestClose={onClose}>
        <View style={styles.coverPickerScreen}>
        <LinearGradient
          colors={[room.top, room.middle, room.bottom]}
          style={styles.coverPickerBackdrop}
          pointerEvents="none"
        />
        <View style={[styles.coverPickerHeader, { paddingTop: insets.top + 10 }]}>
          <BackButton
            label="Details"
            tone="brass"
            accessibilityLabel="Back to the item details"
            onPress={onClose}
          />
          <View style={styles.coverPickerHeading}>
            <Text style={styles.coverPickerKicker}>CHANGE COVER</Text>
            <Text style={styles.coverPickerTitle} numberOfLines={2}>
              {item.title}
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.coverPickerContent,
            { paddingBottom: insets.bottom + 28 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.coverPickerStage}>
            <View
              style={[
                styles.coverPickerPreview,
                { width: previewWidth, height: previewHeight },
              ]}
            >
              {previewUrl ? (
                <Image
                  source={{ uri: previewUrl }}
                  style={{ width: previewWidth, height: previewHeight }}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.coverPickerEmptyPreview}>
                  <Text style={styles.coverPickerEmptyPreviewText}>No cover yet</Text>
                </View>
              )}
              {override ? (
                <View pointerEvents="none" style={styles.coverPickerBadge}>
                  <Text style={styles.coverPickerBadgeText}>MANUALLY CROPPED</Text>
                </View>
              ) : analysis?.crop ? (
                <View pointerEvents="none" style={styles.coverPickerBadge}>
                  <Text style={styles.coverPickerBadgeText}>AUTO-CROPPED</Text>
                </View>
              ) : null}
              {!localSelected && selectedUrl && selectedUrl === item.coverUrl ? (
                <View
                  pointerEvents="none"
                  style={[styles.coverPickerBadge, styles.coverPickerBadgeCurrent]}
                >
                  <Text style={styles.coverPickerBadgeText}>CURRENT</Text>
                </View>
              ) : null}
            </View>
          </View>

          <View style={styles.coverPickerStatus}>
            {searching || preparing ? (
              <ActivityIndicator color={room.brass} size="small" />
            ) : null}
            <Text style={styles.coverPickerStatusText}>{statusText}</Text>
          </View>

          <View style={styles.coverPickerSection}>
            <Text style={styles.coverPickerSectionTitle}>
              {searching
                ? 'Adapter images'
                : candidateCount
                  ? `${candidateCount} images found`
                  : 'Adapter images'}
            </Text>
            {candidateCount ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.coverPickerTiles}
              >
                {local ? (
                  <Pressable
                    onPress={() => {
                      selectionTouched.current = true;
                      setOverride(null);
                      setLocalSelected(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Use your own image"
                    accessibilityState={{ selected: localSelected }}
                    style={[
                      styles.coverPickTile,
                      { width: tileWidth, height: tileHeight },
                      localSelected && styles.coverPickTileActive,
                    ]}
                  >
                    <Image
                      source={{ uri: local.previewUrl }}
                      style={styles.coverPickTileImage}
                      resizeMode="cover"
                    />
                    <View style={styles.coverPickTileBadge}>
                      <Text style={styles.coverPickTileBadgeText}>YOURS</Text>
                    </View>
                  </Pressable>
                ) : null}
                {candidates.map((candidate) => {
                  const review = reviews[candidate.url];
                  const active = !localSelected && selectedUrl === candidate.url;
                  return (
                    <Pressable
                      key={candidate.url}
                      onPress={() => {
                        selectionTouched.current = true;
                        setOverride(null);
                        setLocalSelected(false);
                        setSelectedUrl(candidate.url);
                        setError(null);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Use cover from ${candidate.source}`}
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.coverPickTile,
                        { width: tileWidth, height: tileHeight },
                        active && styles.coverPickTileActive,
                      ]}
                    >
                      <Image
                        source={{ uri: review?.previewUrl ?? candidate.url }}
                        style={styles.coverPickTileImage}
                        resizeMode="cover"
                      />
                      {candidate.url === item.coverUrl ? (
                        <View style={styles.coverPickTileBadge}>
                          <Text style={styles.coverPickTileBadgeText}>NOW</Text>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>

          <View style={styles.coverPickerActions}>
            <Pressable
              onPress={() => void pickImage()}
              disabled={preparing || uploading}
              accessibilityRole="button"
              accessibilityLabel="Upload an image from your device"
              style={({ pressed }) => [
                styles.coverPickerButton,
                (preparing || uploading) && styles.coverPickerButtonDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.coverPickerButtonText} numberOfLines={1}>
                Upload image
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void takePhoto()}
              disabled={preparing || uploading}
              accessibilityRole="button"
              accessibilityLabel="Take a cover photo"
              style={({ pressed }) => [
                styles.coverPickerButton,
                (preparing || uploading) && styles.coverPickerButtonDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.coverPickerButtonText} numberOfLines={1}>
                Take photo
              </Text>
            </Pressable>
          </View>

          {previewUrl ? (
            <Pressable
              onPress={openCropEditor}
              disabled={preparing || uploading || cropping}
              accessibilityRole="button"
              accessibilityLabel="Crop this cover"
              hitSlop={6}
              style={({ pressed }) => [
                styles.coverPickerCropButton,
                (preparing || uploading || cropping) && styles.coverPickerButtonDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.coverPickerCropButtonText}>Crop cover</Text>
            </Pressable>
          ) : null}

          {error ? <Text style={styles.coverPickerError}>{error}</Text> : null}

          <Pressable
            onPress={() => void submitCover()}
            disabled={!canUse}
            accessibilityRole="button"
            accessibilityLabel="Use this cover"
            style={({ pressed }) => [
              styles.coverPickerSubmit,
              !canUse && styles.coverPickerButtonDisabled,
              pressed && canUse && styles.pressed,
            ]}
          >
            {uploading ? (
              <ActivityIndicator color={room.brassInk} />
            ) : (
              <Text style={styles.coverPickerSubmitText}>
                {localSelected ? 'Upload this image' : 'Use this cover'}
              </Text>
            )}
          </Pressable>
        </ScrollView>
        </View>
      </Modal>
      {cropEditor ? (
        <CoverCropEditor
          uri={cropEditor.uri}
          title={item.title}
          initialCrop={cropEditor.initialCrop}
          busy={cropping}
          onCancel={() => setCropEditor(null)}
          onApply={(crop, aspect) => void applyCrop(crop, aspect)}
        />
      ) : null}
    </>
  );
}
