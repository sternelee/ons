import { mount, platform } from "nsh";
import { Window } from "nsh/desktop";
import { EdgeBar } from "./src/EdgeBar";
import { MobileApp } from "./src/MobileApp";
import { OneApp, store } from "./src/OneApp";

function Root() {
  // Desktop (macOS/Windows/Linux/web): main window + always-on-top Edge HUD.
  if (platform.desktop) {
    return (
      <>
        <Window
          id="main"
          title="One"
          titleBar={{ style: "hidden", height: 36 }}
          defaultSize={{ width: 1240, height: 820 }}
          minSize={{ width: 900, height: 580 }}
          defaultPosition="center"
          restoreBounds
        >
          <OneApp />
        </Window>

        {/* M3: always-on-top edge HUD, transparent and out of the taskbar. */}
        <Window
          id="edge"
          title="One Edge"
          kind="overlay"
          titleBar={{ style: "hidden" }}
          frame="none"
          level="floating"
          resizable={false}
          minimizable={false}
          maximizable={false}
          closable={false}
          focusable={false}
          activate={false}
          taskbar={false}
          transparent
          shadow={false}
          pointerEvents="auto"
          defaultSize={{ width: 54, height: 268 }}
          defaultPosition={{ x: 40, y: 160 }}
        >
          <EdgeBar store={store} />
        </Window>
      </>
    );
  }

  // iOS / iPadOS / Android companion: same NSH TSX control plane, touch-first.
  return <MobileApp store={store} />;
}

mount(() => <Root />);
