jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaProvider: ({ children }: { children: import('react').ReactNode }) =>
      React.createElement(View, null, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Image, StyleSheet } from 'react-native';
import type { CoverCrop } from '../src/coverAnalysis';
import { CoverCropEditor } from '../src/shelves/CoverCropEditor';

type TouchRecord = {
  touchActive: boolean;
  startPageX: number;
  startPageY: number;
  startTimeStamp: number;
  currentPageX: number;
  currentPageY: number;
  currentTimeStamp: number;
  previousPageX: number;
  previousPageY: number;
  previousTimeStamp: number;
};

/** Feeds PanResponder the touch history the native pipeline would report. */
function gesture(startX = 150, startY = 150) {
  const touch: TouchRecord = {
    touchActive: true,
    startPageX: startX,
    startPageY: startY,
    startTimeStamp: 1000,
    currentPageX: startX,
    currentPageY: startY,
    currentTimeStamp: 1000,
    previousPageX: startX,
    previousPageY: startY,
    previousTimeStamp: 1000,
  };

  const event = () => ({
    nativeEvent: {},
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: touch.currentTimeStamp,
      touchBank: [touch],
    },
  });

  return {
    start: () => event(),
    moveTo(x: number, y: number) {
      touch.previousPageX = touch.currentPageX;
      touch.previousPageY = touch.currentPageY;
      touch.previousTimeStamp = touch.currentTimeStamp;
      touch.currentPageX = x;
      touch.currentPageY = y;
      touch.currentTimeStamp += 16;
      return event();
    },
  };
}

function cropRect() {
  return screen.getByLabelText('Move crop rectangle');
}

function rectWidth() {
  return Number(StyleSheet.flatten(cropRect().props.style).width);
}

function renderEditor(initialCrop: CoverCrop) {
  return render(
    <CoverCropEditor
      uri="file:///cover.jpg"
      title="Alpha"
      initialCrop={initialCrop}
      onCancel={jest.fn()}
      onApply={jest.fn()}
    />,
  );
}

describe('CoverCropEditor', () => {
  beforeEach(() => {
    jest
      .spyOn(Image, 'getSize')
      .mockImplementation((_uri, onSuccess) => onSuccess?.(400, 600));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('moves a corner by the whole distance dragged since the touch started', async () => {
    await renderEditor({ x: 0.1, y: 0.1, width: 0.35, height: 0.35 });
    const initial = rectWidth();
    const handle = screen.getByLabelText('Crop bottom right');
    const drag = gesture();

    await fireEvent(handle, 'responderGrant', drag.start());
    await fireEvent(handle, 'responderMove', drag.moveTo(190, 150));
    await fireEvent(handle, 'responderMove', drag.moveTo(230, 150));

    // The crop is rendered at its natural pixel size, so a 80px drag right
    // should widen the rectangle by exactly 80px.
    expect(rectWidth()).toBeCloseTo(initial + 80, 0);
  });

  it('drags the whole rectangle by the full distance', async () => {
    await renderEditor({ x: 0.2, y: 0.2, width: 0.3, height: 0.3 });
    const before = StyleSheet.flatten(cropRect().props.style);
    const drag = gesture();

    await fireEvent(cropRect(), 'responderGrant', drag.start());
    await fireEvent(cropRect(), 'responderMove', drag.moveTo(150, 190));
    await fireEvent(cropRect(), 'responderMove', drag.moveTo(150, 230));

    const after = StyleSheet.flatten(cropRect().props.style);
    expect(Number(after.top)).toBeCloseTo(Number(before.top) + 80, 0);
    expect(Number(after.width)).toBeCloseTo(Number(before.width), 0);
    expect(Number(after.height)).toBeCloseTo(Number(before.height), 0);
  });

  it('never lets the box take over a corner drag that is already running', async () => {
    await renderEditor({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 });

    // The box claims touches on contact, but must decline move negotiation so
    // it cannot terminate a drag owned by one of its corner handles.
    expect(cropRect().props.onStartShouldSetResponder({})).toBe(true);
    expect(cropRect().props.onMoveShouldSetResponder({})).toBe(false);
  });
});
