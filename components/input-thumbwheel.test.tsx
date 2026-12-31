import React from "react";
import renderer, { act as rendererAct } from "react-test-renderer";

import InputThumbwheel from "./input-thumbwheel";

describe("InputThumbwheel", () => {
  describe("Momentum snapping and boundary clamp watchdog timer", () => {
    let activeTrees: renderer.ReactTestRenderer[] = [];

    beforeEach(() => {
      jest.useFakeTimers();
      jest.clearAllMocks();
    });

    afterEach(() => {
      rendererAct(() => {
        jest.runOnlyPendingTimers();
        for (const tree of activeTrees) {
          tree.unmount();
        }
        activeTrees = [];
      });
      jest.useRealTimers();
    });

    const renderThumbwheel = (
      props: React.ComponentProps<typeof InputThumbwheel>
    ) => {
      let tree: renderer.ReactTestRenderer | undefined;
      rendererAct(() => {
        tree = renderer.create(<InputThumbwheel {...props} />);
      });
      if (!tree) {
        throw new Error("Failed to render InputThumbwheel");
      }
      activeTrees.push(tree);

      const container = tree.root
        .findAllByProps({
          testID: props.testID ?? "thumbwheel-picker",
        })
        .find((node) => typeof node.props.onLayout === "function");
      if (!container) {
        throw new Error("Failed to find container with onLayout");
      }
      rendererAct(() => {
        container.props.onLayout({
          nativeEvent: { layout: { height: 84, width: 360 } },
        });
      });

      const scrollView = tree.root.findByProps({
        testID: `${props.testID ?? "thumbwheel-picker"}-scroll-view`,
      });

      return { container, scrollView, tree };
    };

    it("provides explicit snapToOffsets to eliminate fractional density cumulative drift", () => {
      const { scrollView } = renderThumbwheel({
        max: 10,
        min: 0,
        step: 1,
        testID: "thumbwheel-test",
        value: 0,
      });

      expect(scrollView.props.snapToOffsets).toEqual([
        0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200,
      ]);
    });

    it("settles directly onto nearest tick on momentum scroll end without secondary programmatic scrolling", () => {
      const onChangeValue = jest.fn();
      const { scrollView } = renderThumbwheel({
        max: 60,
        min: 0,
        onChangeValue,
        step: 1,
        testID: "thumbwheel-test",
        value: 10,
      });

      rendererAct(() => {
        scrollView.props.onMomentumScrollEnd({
          nativeEvent: {
            contentOffset: { x: 202, y: 0 },
          },
        });
      });

      expect(onChangeValue).not.toHaveBeenCalled();

      rendererAct(() => {
        scrollView.props.onMomentumScrollEnd({
          nativeEvent: {
            contentOffset: { x: 242, y: 0 },
          },
        });
      });

      expect(onChangeValue).toHaveBeenCalledWith(12);
    });

    it("releases interaction lock and emits both callbacks after 150 ms watchdog when clamped at min or max", () => {
      const onMinChange = jest.fn();
      const onMinCommit = jest.fn();
      const minRender = renderThumbwheel({
        max: 99,
        min: 0,
        onChangeValue: onMinChange,
        onCommitValue: onMinCommit,
        step: 1,
        testID: "thumbwheel-min",
        value: 10,
      });

      rendererAct(() => {
        minRender.scrollView.props.onScrollBeginDrag();
        minRender.scrollView.props.onScrollEndDrag({
          nativeEvent: {
            contentOffset: { x: 0, y: 0 },
            velocity: { x: -3.5, y: 0 },
          },
        });
      });

      rendererAct(() => {
        jest.advanceTimersByTime(100);
      });
      expect(onMinChange).not.toHaveBeenCalled();
      expect(onMinCommit).not.toHaveBeenCalled();

      rendererAct(() => {
        jest.advanceTimersByTime(50);
      });
      expect(onMinChange).toHaveBeenCalledWith(0);
      expect(onMinCommit).toHaveBeenCalledWith(0);

      const onMaxChange = jest.fn();
      const onMaxCommit = jest.fn();
      const maxRender = renderThumbwheel({
        max: 99,
        min: 0,
        onChangeValue: onMaxChange,
        onCommitValue: onMaxCommit,
        step: 1,
        testID: "thumbwheel-max",
        value: 90,
      });

      rendererAct(() => {
        maxRender.scrollView.props.onScrollBeginDrag();
        maxRender.scrollView.props.onScrollEndDrag({
          nativeEvent: {
            contentOffset: { x: 1980, y: 0 },
            velocity: { x: 4.2, y: 0 },
          },
        });
      });

      rendererAct(() => {
        jest.advanceTimersByTime(100);
      });
      expect(onMaxChange).not.toHaveBeenCalled();
      expect(onMaxCommit).not.toHaveBeenCalled();

      rendererAct(() => {
        jest.advanceTimersByTime(50);
      });
      expect(onMaxChange).toHaveBeenCalledWith(99);
      expect(onMaxCommit).toHaveBeenCalledWith(99);
    });

    it("clears watchdog timer immediately when onMomentumScrollEnd arrives before timeout", () => {
      const onChangeValue = jest.fn();
      const { scrollView } = renderThumbwheel({
        max: 60,
        min: 0,
        onChangeValue,
        step: 1,
        testID: "thumbwheel-test",
        value: 10,
      });

      rendererAct(() => {
        scrollView.props.onScrollBeginDrag();
        scrollView.props.onScrollEndDrag({
          nativeEvent: {
            contentOffset: { x: 300, y: 0 },
            velocity: { x: 1.5, y: 0 },
          },
        });
      });

      rendererAct(() => {
        jest.advanceTimersByTime(50);
      });

      rendererAct(() => {
        scrollView.props.onMomentumScrollEnd({
          nativeEvent: {
            contentOffset: { x: 320, y: 0 },
          },
        });
      });

      expect(onChangeValue).toHaveBeenCalledWith(16);

      rendererAct(() => {
        jest.advanceTimersByTime(200);
      });

      expect(onChangeValue).toHaveBeenCalledTimes(1);
    });

    it("settles immediately without scheduling watchdog when drag ends with near-zero velocity", () => {
      const onChangeValue = jest.fn();
      const { scrollView } = renderThumbwheel({
        max: 60,
        min: 0,
        onChangeValue,
        step: 1,
        testID: "thumbwheel-test",
        value: 10,
      });

      rendererAct(() => {
        scrollView.props.onScrollBeginDrag();
        scrollView.props.onScrollEndDrag({
          nativeEvent: {
            contentOffset: { x: 260, y: 0 },
            velocity: { x: 0.01, y: 0 },
          },
        });
      });

      expect(onChangeValue).toHaveBeenCalledWith(13);
    });

    it("supports dual-channel dispatch: emits onCommitValue when deceleration halts", () => {
      const onChangeValue = jest.fn();
      const onCommitValue = jest.fn();
      const { scrollView } = renderThumbwheel({
        max: 60,
        min: 0,
        onChangeValue,
        onCommitValue,
        step: 1,
        testID: "thumbwheel-test",
        value: 10,
      });

      rendererAct(() => {
        scrollView.props.onMomentumScrollEnd({
          nativeEvent: {
            contentOffset: { x: 300, y: 0 },
          },
        });
      });

      expect(onChangeValue).toHaveBeenCalledWith(15);
      expect(onCommitValue).toHaveBeenCalledWith(15);
    });
  });
});
