import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { OneApp } from "./src/OneApp";

mount(() => (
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
));
