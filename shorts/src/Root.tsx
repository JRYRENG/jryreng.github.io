import React from "react";
import { Composition } from "remotion";
import { Ep01 } from "./episodes/ep01/Ep01";
import { DURATION, FPS } from "./episodes/ep01/context";
import { Ep02 } from "./episodes/ep02/Ep02";
import { DURATION as DUR2 } from "./episodes/ep02/context";
import { Ep03 } from "./episodes/ep03/Ep03";
import { DURATION as DUR3 } from "./episodes/ep03/context";
import { Ep04 } from "./episodes/ep04/Ep04";
import { DURATION as DUR4 } from "./episodes/ep04/context";

export const Root: React.FC = () => (
  <>
    <Composition id="Ep01Voice" component={Ep01} width={1080} height={1920} fps={FPS}
      durationInFrames={Math.round(DURATION * FPS)} defaultProps={{ captions: false }} />
    <Composition id="Ep01Captions" component={Ep01} width={1080} height={1920} fps={FPS}
      durationInFrames={Math.round(DURATION * FPS)} defaultProps={{ captions: true }} />
    <Composition id="Ep02" component={Ep02} width={1080} height={1920} fps={FPS}
      durationInFrames={Math.round(DUR2 * FPS)} defaultProps={{ captions: true }} />
    <Composition id="Ep03" component={Ep03} width={1080} height={1920} fps={FPS}
      durationInFrames={Math.round(DUR3 * FPS)} defaultProps={{ diag: false }} />
    <Composition id="Ep03Diag" component={Ep03} width={1080} height={1920} fps={FPS}
      durationInFrames={Math.round(DUR3 * FPS)} defaultProps={{ diag: true }} />
    <Composition id="Ep04" component={Ep04} width={1080} height={1920} fps={FPS}
      durationInFrames={Math.round(DUR4 * FPS)} defaultProps={{ diag: false }} />
    <Composition id="Ep04Diag" component={Ep04} width={1080} height={1920} fps={FPS}
      durationInFrames={Math.round(DUR4 * FPS)} defaultProps={{ diag: true }} />
  </>
);
