import { act, fireEvent } from "@testing-library/react-native";
import React from "react";

import * as ForegroundModule from "@/modules/cron-foreground-service/index";
import { Settings } from "@/screens/settings";
import {
  isBackgroundAudioOnlyAllowedAtom,
  isHighPrecisionTimerEnabledAtom,
} from "@/stores/settings";
import { storage } from "@/stores/storage";
import { renderWithProviders } from "@/test-utils/render-with-providers";

jest.mock("expo-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
  Stack: {
    Screen: () => null,
  },
}));

describe("Settings screen", () => {
  beforeEach(() => {
    storage.clearAll();
    jest.restoreAllMocks();
  });

  it("toggles high-precision timer and persists to store", async () => {
    jest
      .spyOn(ForegroundModule, "hasNotificationPermission")
      .mockResolvedValue(true);

    const screen = await renderWithProviders(<Settings />);

    expect(screen.store.get(isHighPrecisionTimerEnabledAtom)).toBe(false);

    await act(() => {
      fireEvent.press(screen.getByLabelText("High-precision timer"));
    });
    await screen.rerender(<Settings />);

    expect(screen.store.get(isHighPrecisionTimerEnabledAtom)).toBe(true);

    await act(() => {
      fireEvent.press(screen.getByLabelText("High-precision timer"));
    });
    await screen.rerender(<Settings />);

    expect(screen.store.get(isHighPrecisionTimerEnabledAtom)).toBe(false);
  });

  it("gates audio-only background toggle on notification permissions", async () => {
    const permissionSpy = jest
      .spyOn(ForegroundModule, "hasNotificationPermission")
      .mockResolvedValue(false);

    const blockedScreen = await renderWithProviders(<Settings />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      blockedScreen.getByText("Background audio without notifications")
    ).toBeTruthy();
    expect(blockedScreen.store.get(isBackgroundAudioOnlyAllowedAtom)).toBe(
      false
    );

    await act(() => {
      fireEvent.press(
        blockedScreen.getByTestId("background-audio-only-switch")
      );
    });
    expect(blockedScreen.store.get(isBackgroundAudioOnlyAllowedAtom)).toBe(
      true
    );

    permissionSpy.mockResolvedValue(true);
    const grantedScreen = await renderWithProviders(<Settings />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(
      grantedScreen.queryByText("Background audio without notifications")
    ).toBeNull();
  });
});
