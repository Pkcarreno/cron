import { act, cleanup, fireEvent } from "@testing-library/react-native";
import { createStore } from "jotai";
import React from "react";

import { TimerMode } from "@/helpers/timer/factory";
import { serializeTimerConfig } from "@/helpers/timer/utils/config-serializer";
import { Menu } from "@/screens/menu";
import { storage } from "@/stores/storage";
import {
  emomWorkoutAtom,
  forTimeWorkoutAtom,
  intervalWorkoutAtom,
} from "@/stores/workout";
import { renderWithProviders } from "@/test-utils/render-with-providers";

const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
  useRouter: () => ({
    push: mockPush,
  }),
}));

describe("Menu integration", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storage.clearAll();
  });

  afterEach(() => {
    cleanup();
  });

  it("disables Start and shows inline error at 0 duration, then re-enables and navigates after fixing", async () => {
    const store = createStore();
    store.set(forTimeWorkoutAtom, { timecapMs: 0 });

    const screen = await renderWithProviders(<Menu />, { store });

    const startButton = screen.getByRole("button", { name: "Start" });
    expect(startButton.props.accessibilityState?.disabled).toBe(true);

    await act(() => {
      fireEvent.press(startButton);
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByText("Time cap must be at least 1 second")).toBeTruthy();

    const [minutesTrigger] = screen.getAllByText("00");
    await act(() => {
      fireEvent.press(minutesTrigger);
    });

    const plusFiveButtons = screen.getAllByText("+5");
    await act(() => {
      fireEvent.press(plusFiveButtons[0]);
    });

    const saveButtons = screen.getAllByText("Save");
    await act(() => {
      fireEvent.press(saveButtons[0]);
    });

    expect(screen.queryByText("Time cap must be at least 1 second")).toBeNull();
    expect(startButton.props.accessibilityState?.disabled).toBe(false);

    await act(() => {
      fireEvent.press(startButton);
    });

    expect(mockPush).toHaveBeenCalledWith({
      params: serializeTimerConfig({
        mode: TimerMode.FOR_TIME,
        timecapMs: 5 * 60 * 1000,
      }),
      pathname: "/timer",
    });
  });

  it("supports quick action increments and saving via controlled NumberPickerSheet", async () => {
    const store = createStore();
    const screen = await renderWithProviders(<Menu />, { store });

    const [minutesTrigger] = screen.getAllByText("03");

    await act(() => {
      fireEvent.press(minutesTrigger);
    });

    const plusFiveButtons = screen.getAllByText("+5");
    expect(plusFiveButtons.length).toBeGreaterThan(0);
    await act(() => {
      fireEvent.press(plusFiveButtons[0]);
    });

    const saveButtons = screen.getAllByText("Save");
    await act(() => {
      fireEvent.press(saveButtons[0]);
    });

    expect(store.get(forTimeWorkoutAtom).timecapMs).toBe(8 * 60 * 1000);

    const startButton = screen.getByRole("button", { name: "Start" });
    await act(() => {
      fireEvent.press(startButton);
    });

    expect(mockPush).toHaveBeenCalledWith({
      params: serializeTimerConfig({
        mode: TimerMode.FOR_TIME,
        timecapMs: 8 * 60 * 1000,
      }),
      pathname: "/timer",
    });
  });

  it("updates EMOM presets and persists round duration and total rounds", async () => {
    const store = createStore();
    const screen = await renderWithProviders(<Menu />, { store });

    const pagerView = screen.getByTestId("form-pager-view");
    await act(() => {
      fireEvent(pagerView, "onPageSelected", {
        nativeEvent: { position: 3 },
      });
    });

    const preset45Sec = screen.getByText("45 sec");
    await act(() => {
      fireEvent.press(preset45Sec);
    });

    expect(store.get(emomWorkoutAtom).roundDurationMs).toBe(45_000);

    const startButton = screen.getByRole("button", { name: "Start" });
    await act(() => {
      fireEvent.press(startButton);
    });

    expect(mockPush).toHaveBeenCalledWith({
      params: serializeTimerConfig({
        mode: TimerMode.EMOM,
        roundDurationMs: 45_000,
        totalRounds: 3,
      }),
      pathname: "/timer",
    });
  });

  it("updates INTERVAL TABATA preset and persists work, rest, and total rounds", async () => {
    const store = createStore();
    const screen = await renderWithProviders(<Menu />, { store });

    const pagerView = screen.getByTestId("form-pager-view");
    await act(() => {
      fireEvent(pagerView, "onPageSelected", {
        nativeEvent: { position: 2 },
      });
    });

    const tabataPreset = screen.getByText("TABATA");
    await act(() => {
      fireEvent.press(tabataPreset);
    });

    expect(store.get(intervalWorkoutAtom)).toEqual({
      restMs: 10_000,
      totalRounds: 8,
      workMs: 20_000,
    });

    const startButton = screen.getByRole("button", { name: "Start" });
    await act(() => {
      fireEvent.press(startButton);
    });

    expect(mockPush).toHaveBeenCalledWith({
      params: serializeTimerConfig({
        mode: TimerMode.INTERVAL,
        restMs: 10_000,
        totalRounds: 8,
        workMs: 20_000,
      }),
      pathname: "/timer",
    });
  });
});
