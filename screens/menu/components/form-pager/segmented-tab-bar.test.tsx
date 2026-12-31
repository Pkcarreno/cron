import { act, cleanup, fireEvent } from "@testing-library/react-native";
import * as Haptics from "expo-haptics";
import React from "react";

import { TimerMode } from "@/helpers/timer/factory";
import { renderWithProviders } from "@/test-utils/render-with-providers";

import {
  computePositionFromTouchX,
  computeTabIndexFromTouchX,
  SegmentedTabBar,
} from "./segmented-tab-bar";
import type { FormTabOption } from "./types";

const MOCK_OPTIONS: FormTabOption<TimerMode>[] = [
  { content: null, label: "FOR_TIME", value: TimerMode.FOR_TIME },
  { content: null, label: "AMRAP", value: TimerMode.AMRAP },
  { content: null, label: "INTERVAL", value: TimerMode.INTERVAL },
  { content: null, label: "EMOM", value: TimerMode.EMOM },
  { content: null, label: "STOP_WATCH", value: TimerMode.STOP_WATCH },
];

describe("SegmentedTabBar", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  describe("Touch & Tap Interactions", () => {
    it("executes instant spring transition and emits detent haptics when tapping any tab", async () => {
      const onTabPress = jest.fn();
      const onValueChange = jest.fn();
      const hapticsSpy = jest.spyOn(Haptics, "selectionAsync");

      const screen = await renderWithProviders(
        <SegmentedTabBar
          options={MOCK_OPTIONS}
          selectedIndex={0}
          onTabPress={onTabPress}
          onValueChange={onValueChange}
        />
      );

      const intervalTab = screen.getByTestId("menu-tab-INTERVAL");
      await act(() => {
        fireEvent.press(intervalTab);
      });

      expect(onTabPress).toHaveBeenCalledWith(2, MOCK_OPTIONS[2], {
        animated: true,
      });
      expect(onValueChange).toHaveBeenCalledWith(TimerMode.INTERVAL);
      expect(hapticsSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("Scrubbing Calculations & Detent Logic", () => {
    const centers = [52.5, 145.5, 237.5, 325.5, 431.5];
    const offsets = [0, 105, 186, 289, 362];
    const widths = [105, 81, 103, 73, 139];

    it("computes exact continuous index positions from touch X coordinates", () => {
      expect(computePositionFromTouchX(0, centers)).toBe(0);
      expect(computePositionFromTouchX(52.5, centers)).toBe(0);
      expect(computePositionFromTouchX(145.5, centers)).toBeCloseTo(1, 5);
      expect(
        computePositionFromTouchX((52.5 + 145.5) / 2, centers)
      ).toBeCloseTo(0.5, 5);
      expect(
        computePositionFromTouchX((237.5 + 325.5) / 2, centers)
      ).toBeCloseTo(2.5, 5);
      expect(computePositionFromTouchX(431.5, centers)).toBe(4);
      expect(computePositionFromTouchX(600, centers)).toBe(4);
    });

    it("identifies discrete tab index from touch X within bounding intervals", () => {
      expect(computeTabIndexFromTouchX(0, offsets, widths)).toBe(0);
      expect(computeTabIndexFromTouchX(50, offsets, widths)).toBe(0);
      expect(computeTabIndexFromTouchX(104, offsets, widths)).toBe(0);
      expect(computeTabIndexFromTouchX(105, offsets, widths)).toBe(1);
      expect(computeTabIndexFromTouchX(150, offsets, widths)).toBe(1);
      expect(computeTabIndexFromTouchX(186, offsets, widths)).toBe(2);
      expect(computeTabIndexFromTouchX(300, offsets, widths)).toBe(3);
      expect(computeTabIndexFromTouchX(362, offsets, widths)).toBe(4);
      expect(computeTabIndexFromTouchX(450, offsets, widths)).toBe(4);
    });
  });
});
