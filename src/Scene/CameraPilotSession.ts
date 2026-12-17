import { CameraPoseConversion } from '../Renderer/CameraPoseConversion';
import { RenderView, type CameraPose } from '../Renderer/RenderView';
import type Renderer from '../Renderer/Renderer';
import { cameraWriteRestriction, editableCamera } from './CameraAuthoring';
import type SceneNode from './Types/SceneNode';
import type { TransformPatch } from './Types/Types';

type Gesture = {
  preview: NonNullable<ReturnType<SceneNode['beginPosePreview']>>;
  parent: SceneNode | undefined;
  parentRevision?: number;
  start: { translate: number[]; angles: number[]; scale: number[] };
  local?: ReturnType<CameraPoseConversion['toLocal']>;
};

function same(a: readonly number[], b: readonly number[]) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

// Input handlers supply a desired rigid world pose. Selection and editor navigation are independent.
export default class CameraPilotSession {
  private readonly conversion = new CameraPoseConversion();
  private readonly startView = new RenderView();
  private gesture?: Gesture;
  private saving = false;
  private closed = false;

  private constructor(
    readonly node: SceneNode,
    private readonly renderer: Renderer,
    private readonly previewActive: () => boolean,
    private readonly camera: NonNullable<SceneNode['cameraRuntime']>,
    private readonly onCancel?: () => void,
  ) {}

  static restriction(node: SceneNode, renderer: Renderer, previewActive: boolean) {
    const { scene, cameraRuntime } = node;
    if (!cameraRuntime?.active || renderer.previewCamera !== cameraRuntime || !scene.isOpenPlacement(node)) {
      return 'Choose an active camera to pilot.';
    }
    if (!editableCamera(node)) return 'This camera placement is read-only.';
    if (scene.sceneHistoryPending) return 'Wait for the current scene edit to finish.';
    return cameraWriteRestriction({ renderer, mode: renderer.viewMode, playback: renderer.playback },
      previewActive || !!node.positionPreview, node.parent, 'camera');
  }

  static open(node: SceneNode, renderer: Renderer, previewActive: () => boolean, onCancel?: () => void) {
    const camera = node.cameraRuntime;
    if (!camera || node.scene.cancelViewportDrag || node.scene.transformSavePending
      || this.restriction(node, renderer, previewActive())) return;
    // Stay registered between gestures so structural changes also close an idle pilot.
    node.scene.cancelCameraPilot?.();
    const session = new CameraPilotSession(node, renderer, previewActive, camera, onCancel);
    node.scene.cancelCameraPilot = session.interrupt;
    return session;
  }

  get active() { return !this.closed; }
  get moving() { return !!this.gesture; }
  get pending() { return this.saving; }

  // Capture each gesture separately so an earlier committed move survives Escape.
  begin(): CameraPose | undefined {
    const { node, renderer } = this;
    if (this.closed || this.saving || this.gesture || node.scene.cancelViewportDrag) return;
    if (node.cameraRuntime !== this.camera || CameraPilotSession.restriction(node, renderer, this.previewActive())) {
      this.cancel();
      return;
    }
    this.camera.evaluateView(this.startView);
    const parent = node.parent;
    const live = node.transformRuntime;
    const preview = node.beginPosePreview();
    if (!preview) return;
    this.gesture = {
      preview, parent, parentRevision: parent?.renderNode.worldRevision,
      start: { translate: [...live.position], angles: [...live.rotation], scale: [...live.scale] },
    };
    node.scene.cancelViewportDrag = this.cancel;
    return this.startView;
  }

  private current() {
    const { node, renderer, gesture } = this;
    if (!gesture) return;
    const { parent, start } = gesture;
    const live = node.transformRuntime;
    if (gesture.preview.current() && node.cameraRuntime === this.camera && this.camera.active
      && renderer.viewMode === 'camera' && renderer.previewCamera === this.camera
      && !renderer.playback?.active && !renderer.playback?.solo && !this.previewActive()
      && node.parent === parent && parent?.renderNode.worldRevision === gesture.parentRevision
      && same(live.position, start.translate) && same(live.rotation, start.angles) && same(live.scale, start.scale)
      && node.scene.cancelViewportDrag === this.cancel) return gesture;
    this.cancel();
  }

  preview(world: CameraPose): boolean {
    const gesture = this.current();
    if (!gesture) return false;
    try {
      const local = this.conversion.toLocal(world, this.node.renderNode.parentNode, gesture.start);
      gesture.preview.update(local.translate, local.rotate);
      gesture.local = local;
      return true;
    } catch (error) {
      this.cancel();
      throw error;
    }
  }

  private detach() {
    this.gesture = undefined;
    if (this.node.scene.cancelViewportDrag === this.cancel) this.node.scene.cancelViewportDrag = undefined;
  }

  async commit(): Promise<boolean> {
    const gesture = this.current();
    if (!gesture) return false;
    const { node, renderer } = this;
    const { local, start, preview } = gesture;
    this.detach();
    try {
      if (!local) return false;
      if (CameraPilotSession.restriction(node, renderer, this.previewActive())) {
        this.cancel();
        return false;
      }
      const patch: TransformPatch = {};
      if (!same(local.translate, start.translate)) patch.translate = local.translate;
      if (!same(local.rotate, start.angles)) patch.rotate = local.rotate;
      if (!patch.translate && !patch.rotate) return false;
      // Keep the last sample on screen until the confirmed pose is published or the save fails.
      this.saving = true;
      const saved = await node.scene.commitTransform(node, patch, 'Pilot Camera');
      if (!saved) this.cancel();
      return saved;
    } finally {
      preview.release();
      this.saving = false;
    }
  }

  private readonly interrupt = (transform?: SceneNode) => {
    if (transform) {
      // Our own commit publishes the confirmed Transform while the session is saving.
      if (this.saving || (transform !== this.node && !this.node.isAncestor(transform))) return;
    }
    this.cancel();
  };

  readonly cancel = () => {
    if (this.closed) return;
    this.closed = true;
    if (this.node.scene.cancelCameraPilot === this.interrupt) this.node.scene.cancelCameraPilot = undefined;
    this.gesture?.preview.release();
    this.detach();
    this.onCancel?.();
  };
}
