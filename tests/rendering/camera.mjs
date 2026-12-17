import { mat4, vec4 } from 'wgpu-matrix';
import { projectSpotLightGuide } from '../../src/Scene/spotLightGuide';
import EditorCamera from '../../src/Renderer/Camera';
import { RenderView, SubmittedView } from '../../src/Renderer/RenderView';

export function verifyCamera(check) {
  const equal = (a, b, label) => check(a.every((v, i) => Math.abs(v - b[i]) < 1e-5), label);
  const camera = new EditorCamera();
  const view = new RenderView();
  const submitted = new SubmittedView();
  const frame = (width = 320, height = 200) => {
    camera.updatePosition(1 / 60, 0);
    view.setPose(camera);
    view.update(width, height);
    submitted.capture(view);
  };

  frame();
  const pose = mat4.rotationX(-35 * Math.PI / 180);
  mat4.translate(pose, [0, 0, 5], pose);
  equal(view.cameraToWorld, pose, 'Default editor orbit');
  equal(view.worldToCamera, mat4.inverse(pose), 'Camera matrix direction');
  equal(view.lens.matrix, mat4.perspective(Math.PI / 4, 1.6, 0.125, 2000), 'Default lens');
  for (let i = 0; i < 30; i++) frame();
  check(camera.poseRevision === 1 && view.poseRevision === 1 && view.lens.revision === 1
    && view.revision === 1 && view.viewportRevision === 1, 'Repeated stationary camera evaluation');

  camera.changeRotation(20, 35);
  camera.changeOffset(-8);
  frame();
  equal(view.cameraToWorld, mat4.translate(mat4.rotationY(Math.PI / 9), [0, 0, 2.5]), 'Orbit and zoom');
  check(view.lens.revision === 1, 'Orbit recomputed projection');
  const last = mat4.copy(submitted.viewProjection);
  camera.position[0] = 2;
  camera.updatePose();
  view.setPose(camera);
  view.update(320, 200);
  equal(submitted.viewProjection, last, 'Pending frame changed picking');
  equal(submitted.inverseViewProjection, mat4.inverse(last), 'Pending frame changed inverse');
  submitted.capture(view);
  equal(submitted.inverseViewProjection, mat4.inverse(view.viewProjection), 'Stale picking inverse');

  const poseRevision = view.poseRevision;
  frame(640, 400);
  check(view.lens.revision === 1 && view.viewportRevision === 2, 'Same aspect recomputed perspective');
  frame(400, 400);
  view.lens.verticalFov = 60;
  view.lens.near = 0.5;
  view.lens.far = 50;
  frame(400, 400);
  equal(view.lens.matrix, mat4.perspective(Math.PI / 3, 1, 0.5, 50), 'Perspective resize and lens edits');
  check(view.lens.revision === 3 && view.poseRevision === poseRevision, 'Lens dirty tracking');

  view.lens.mode = 'Orthographic';
  view.setViewportPixelSize(800.2, 479.9);
  frame();
  equal(view.lens.matrix, mat4.ortho(-10, 10, -6, 6, -200, 200), 'Editor pixel scale');
  frame(640, 400);
  check(view.lens.revision === 4, 'Render scale changed orthographic projection');
  view.clearViewportPixelSize();
  frame();
  equal(view.lens.matrix, mat4.ortho(-4, 4, -2.5, 2.5, -200, 200), 'Canvas fallback');

  // A different source can have the same revision. WebGPU depth runs from 0 to 1.
  view.setPose({ cameraToWorld: mat4.translation([1, 2, 3]), poseRevision: camera.poseRevision });
  view.lens.mode = 'Perspective';
  view.update(400, 400);
  submitted.capture(view);
  for (const [depth, z] of [[0, 2.5], [1, -47]]) {
    const p = vec4.transformMat4([0, 0, depth, 1], submitted.inverseViewProjection);
    check(Math.abs(p[2] / p[3] - z) < 0.001, 'Picking ray depth ' + depth);
  }

  const spot = {
    worldPosition: [1, 2, 0, 1], directionToLight: [0, 0, 1, 0],
    props: { spotRange: 3, spotInnerAngle: 15, spotOuterAngle: 30 },
  };
  const guide = projectSpotLightGuide(spot, submitted.viewProjection);
  const aim = guide.handles.find(handle => handle.kind === 'aim');
  check(aim.x === 50 && aim.y === 50 && guide.outer && guide.inner, 'Spotlight guide alignment');

  // Inline shader previews use a separate controller, looking straight at a plane.
  const inline = new EditorCamera(1.4);
  inline.rotateX = 0;
  inline.updatePose();
  equal(inline.cameraToWorld, mat4.translation([0, 0, 1.4]), 'Inline shader preview pose');
  const restored = new EditorCamera(camera.offset, camera.position.slice());
  restored.rotateX = camera.rotateX;
  restored.finalRotateY = camera.finalRotateY;
  restored.updatePose();
  equal(restored.cameraToWorld, camera.cameraToWorld, 'Restored navigation preferences');

  const moving = new EditorCamera();
  moving.rotateY = 90;
  moving.moveDirection[2] = 1;
  moving.updatePosition(0.1, 0);
  equal(moving.position, [1, 0, 0, 1], 'Movement relative to yaw');
  moving.moveDirection[2] = 0;
  moving.updatePosition(0.1, 100);
  const settled = moving.poseRevision;
  moving.updatePosition(0.1, 200);
  check(moving.poseRevision === settled, 'Stopped movement kept updating pose');
}
