import React from "react";

import { TimerMode } from "@/helpers/timer/factory";
import type { UISessionSummary } from "@/hooks/use-timer";
import { renderWithProviders } from "@/test-utils/render-with-providers";

import { SummaryFace } from "./summary-face";

describe("SummaryFace", () => {
  const baseSummary: UISessionSummary = {
    activeSessionTimeMs: 600_000,
    checkpoints: [],
    endedAt: new Date(1_700_000_600_000),
    fullyCompleted: true,
    roundsCompleted: 0,
    startedAt: new Date(1_700_000_000_000),
    totalSessionTimeMs: 610_000,
  };

  const handleEndSession = jest.fn();
  const handleResumeSession = jest.fn();

  it("omits the Rounds tile in FOR_TIME and STOP_WATCH modes while showing Lap headers", async () => {
    const forTimeScreen = await renderWithProviders(
      <SummaryFace
        handleEndSession={handleEndSession}
        handleResumeSession={handleResumeSession}
        mode={TimerMode.FOR_TIME}
        summary={{ ...baseSummary, roundsCompleted: 0 }}
      />
    );

    expect(forTimeScreen.queryByText("Rounds")).toBeNull();
    expect(forTimeScreen.getByText("Total Time")).toBeTruthy();
    expect(forTimeScreen.getByText("Active Time")).toBeTruthy();

    const stopwatchScreen = await renderWithProviders(
      <SummaryFace
        handleEndSession={handleEndSession}
        handleResumeSession={handleResumeSession}
        mode={TimerMode.STOP_WATCH}
        summary={{
          ...baseSummary,
          checkpoints: [
            {
              elapsedTimeMs: 30_000,
              lap: 1,
              lapDeltaMs: 0,
              lapDurationMs: 30_000,
              recordedAt: new Date(),
            },
          ],
          roundsCompleted: 0,
        }}
      />
    );

    expect(stopwatchScreen.queryByText("Rounds")).toBeNull();
    expect(stopwatchScreen.getByText("Lap")).toBeTruthy();
  });

  it("displays the Rounds tile with roundsCompleted in AMRAP and INTERVAL modes", async () => {
    const amrapScreen = await renderWithProviders(
      <SummaryFace
        handleEndSession={handleEndSession}
        handleResumeSession={handleResumeSession}
        mode={TimerMode.AMRAP}
        summary={{
          ...baseSummary,
          checkpoints: [
            {
              elapsedTimeMs: 120_000,
              lap: 1,
              lapDeltaMs: 0,
              lapDurationMs: 120_000,
              recordedAt: new Date(),
            },
            {
              elapsedTimeMs: 250_000,
              lap: 2,
              lapDeltaMs: 10_000,
              lapDurationMs: 130_000,
              recordedAt: new Date(),
            },
          ],
          roundsCompleted: 5,
        }}
      />
    );

    expect(amrapScreen.getByText("Rounds")).toBeTruthy();
    expect(amrapScreen.getByText("5")).toBeTruthy();

    const intervalScreen = await renderWithProviders(
      <SummaryFace
        handleEndSession={handleEndSession}
        handleResumeSession={handleResumeSession}
        mode={TimerMode.INTERVAL}
        summary={{ ...baseSummary, roundsCompleted: 8 }}
      />
    );

    expect(intervalScreen.getByText("Rounds")).toBeTruthy();
    expect(intervalScreen.getByText("8")).toBeTruthy();
  });

  it("renders checkpoints table with 2-decimal fixed precision for Time, Duration, and Delta", async () => {
    const screen = await renderWithProviders(
      <SummaryFace
        handleEndSession={handleEndSession}
        handleResumeSession={handleResumeSession}
        mode={TimerMode.STOP_WATCH}
        summary={{
          ...baseSummary,
          checkpoints: [
            {
              elapsedTimeMs: 45_250,
              lap: 1,
              lapDeltaMs: 0,
              lapDurationMs: 45_250,
              recordedAt: new Date(),
            },
            {
              elapsedTimeMs: 91_000,
              lap: 2,
              lapDeltaMs: 500,
              lapDurationMs: 45_750,
              recordedAt: new Date(),
            },
          ],
          roundsCompleted: 0,
        }}
      />
    );

    expect(screen.getAllByText("45.25s").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("+0.00s")).toBeTruthy();
    expect(screen.getByText("45.75s")).toBeTruthy();
    expect(screen.getByText("+0.50s")).toBeTruthy();
  });
});
