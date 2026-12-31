import "react-native-gesture-handler/jestSetup";
import {
  AndroidHaptics,
  ImpactFeedbackStyle,
  NotificationFeedbackType,
} from "expo-haptics";
import React from "react";
import { Text } from "react-native";
import type {
  LongPressGesture,
  TapGesture,
} from "react-native-gesture-handler";
import {
  GestureDetector,
  GestureHandlerRootView,
  State,
} from "react-native-gesture-handler";
import { fireGestureHandler } from "react-native-gesture-handler/jest-utils";
import renderer, { act } from "react-test-renderer";

import {
  triggerAndroidHaptic,
  triggerHaptic,
  triggerType,
} from "@/helpers/haptics";

import { PressableArea } from "./pressable-area";

jest.mock("@/helpers/haptics", () => ({
  triggerAndroidHaptic: jest.fn(),
  triggerHaptic: jest.fn(),
  triggerType: {
    Impact: "Impact",
    Notification: "Notification",
    Selection: "Selection",
  },
}));

interface RenderOptions {
  deadZone?: number;
  doubleTapCooldownMs?: number;
  onDoublePress?: () => void;
  onLongPress?: () => void;
  onPress?: () => void;
  onUnassignedTap?: () => void;
}

let activeTrees: renderer.ReactTestRenderer[] = [];

const renderPressableArea = (options: RenderOptions = {}) => {
  let tree: renderer.ReactTestRenderer | undefined;

  act(() => {
    tree = renderer.create(
      <GestureHandlerRootView>
        <PressableArea {...options}>
          <Text>Test Child</Text>
        </PressableArea>
      </GestureHandlerRootView>
    );
  });

  if (!tree) {
    throw new Error("Failed to render PressableArea");
  }

  activeTrees.push(tree);

  const detector = tree.root.findByType(GestureDetector);
  const [doubleTap, longPress, singleTap] = (
    "gestures" in detector.props.gesture
      ? detector.props.gesture.gestures
      : detector.props.gesture.toGestureArray()
  ) as [TapGesture, LongPressGesture, TapGesture];

  return {
    detector,
    doubleTap,
    longPress,
    singleTap,
    tree,
  };
};

describe("PressableArea", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    act(() => {
      jest.runOnlyPendingTimers();
      for (const tree of activeTrees) {
        tree.unmount();
      }
      activeTrees = [];
    });
    jest.useRealTimers();
  });

  it("verifies single-tap events trigger the primary press callback without triggering double-press or long-press", () => {
    const onDoublePress = jest.fn();
    const onLongPress = jest.fn();
    const onPress = jest.fn();

    const { singleTap } = renderPressableArea({
      onDoublePress,
      onLongPress,
      onPress,
    });

    act(() => {
      fireGestureHandler(singleTap, [{ state: State.ACTIVE }]);
    });

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onDoublePress).not.toHaveBeenCalled();
    expect(onLongPress).not.toHaveBeenCalled();
    expect(triggerHaptic).toHaveBeenCalledWith({
      mode: ImpactFeedbackStyle.Medium,
      type: triggerType.Impact,
    });
  });

  it("verifies double-tap events within threshold trigger double-press callback without firing single-tap", () => {
    const onDoublePress = jest.fn();
    const onLongPress = jest.fn();
    const onPress = jest.fn();

    const { doubleTap } = renderPressableArea({
      onDoublePress,
      onLongPress,
      onPress,
    });

    expect(doubleTap.config.numberOfTaps).toBe(2);
    expect(doubleTap.config.runOnJS).toBe(true);

    act(() => {
      fireGestureHandler(doubleTap, [{ state: State.ACTIVE }]);
    });

    expect(onDoublePress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    expect(onLongPress).not.toHaveBeenCalled();
    expect(triggerHaptic).toHaveBeenCalledWith({
      mode: NotificationFeedbackType.Success,
      type: triggerType.Notification,
    });
  });

  it("verifies long-press events past minimum duration trigger reset callback without firing single-tap", () => {
    const onDoublePress = jest.fn();
    const onLongPress = jest.fn();
    const onPress = jest.fn();

    const { longPress } = renderPressableArea({
      onDoublePress,
      onLongPress,
      onPress,
    });

    const longPressConfig = longPress.config as typeof longPress.config & {
      minDurationMs?: number;
    };
    expect(longPressConfig.minDurationMs ?? longPressConfig.minDuration).toBe(
      600
    );
    expect(longPress.config.runOnJS).toBe(true);

    act(() => {
      fireGestureHandler(longPress, [{ state: State.ACTIVE }]);
    });

    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    expect(onDoublePress).not.toHaveBeenCalled();
    expect(triggerAndroidHaptic).toHaveBeenCalledWith(
      AndroidHaptics.Long_Press,
      {
        mode: ImpactFeedbackStyle.Heavy,
        type: triggerType.Impact,
      }
    );
  });

  it("debounces rapid consecutive double-tap triggers within cooldown period", () => {
    const onDoublePress = jest.fn();

    const { doubleTap } = renderPressableArea({
      doubleTapCooldownMs: 400,
      onDoublePress,
    });

    act(() => {
      fireGestureHandler(doubleTap, [{ state: State.ACTIVE }]);
    });
    expect(onDoublePress).toHaveBeenCalledTimes(1);

    act(() => {
      fireGestureHandler(doubleTap, [{ state: State.ACTIVE }]);
    });
    expect(onDoublePress).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(450);
      fireGestureHandler(doubleTap, [{ state: State.ACTIVE }]);
    });
    expect(onDoublePress).toHaveBeenCalledTimes(2);
  });

  it("enforces mutual exclusion via requireToFail and triggers onUnassignedTap without press haptics", () => {
    const onDoublePress = jest.fn();
    const onLongPress = jest.fn();
    const onUnassignedTap = jest.fn();

    const { detector, doubleTap, longPress, singleTap } = renderPressableArea({
      onDoublePress,
      onLongPress,
      onUnassignedTap,
    });

    expect(singleTap.config.requireToFail).toContain(doubleTap);
    expect(singleTap.config.requireToFail).toContain(longPress);
    const composedGestures = (detector.props.gesture as { gestures: unknown[] })
      .gestures;
    expect(composedGestures).toEqual([doubleTap, longPress, singleTap]);

    act(() => {
      fireGestureHandler(singleTap, [{ state: State.ACTIVE }]);
    });

    expect(onUnassignedTap).toHaveBeenCalledTimes(1);
    expect(triggerHaptic).not.toHaveBeenCalled();
    expect(triggerAndroidHaptic).not.toHaveBeenCalled();
  });
});
