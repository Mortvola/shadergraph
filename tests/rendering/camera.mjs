import { mat4, vec4 } from 'wgpu-matrix';
import { CameraGuide } from '../../src/Scene/cameraGuide';
import { projectPoint, projectSegment } from '../../src/Scene/guideProjection';
import { projectSpotLightGuide } from '../../src/Scene/spotLightGuide';
import CameraProps from '../../src/Renderer/Properties/CameraProps';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import EditorCamera from '../../src/Renderer/Camera';
import { RenderView, SubmittedView } from '../../src/Renderer/RenderView';

function verifyCameraGuide(check) {
  const parent = new RenderNode();
  const node = new RenderNode();
  parent.addNode(node);
  const camera = new CameraProps({ fieldOfView: 90, nearClip: 1, farClip: 3 }).bind(node);
  const guide = new CameraGuide();
  const editor = new RenderView();
  const frame = new SubmittedView();
  Object.assign(editor.lens, { mode: 'Orthographic', orthographicSize: 5, near: -20, far: 20 });
  const draw = (width = 400, height = 200) => {
    editor.update(width, height);
    frame.capture(editor);
    return guide.project(camera, frame);
  };

  const initial = draw();
  check(initial.near.startsWith('M40.000 40.000L60.000 40.000')
    && initial.far.startsWith('M20.000 20.000L80.000 20.000'), 'Perspective guide clip planes');
  check(initial.sides.startsWith('M40.000 40.000L20.000 20.000')
    && initial.rays.startsWith('M50.000 50.000L40.000 40.000')
    && initial.up.includes('50.000 38.000'), 'Perspective edges, rays and up');
  for (let i = 0; i < 30; i++) check(draw() === initial, 'Stationary guide rebuilt');
  check(draw(800, 400) === initial, 'Render scale invalidated the guide');

  parent.setScale(0, 3, -2);
  parent.setPosition(1, 0, 0);
  parent.setFromAngles(0, 0, Math.PI / 2);
  parent.enabled = false;
  check(!camera.prepareView(new RenderView()), 'Disabled camera became renderable');
  const rotated = draw();
  check(rotated.near.startsWith('M50.000 70.000L50.000 30.000')
    && rotated.up.includes('49.000 50.000'), 'Disabled camera guide lost parent pose or inherited scale');
  editor.setPose({ cameraToWorld: mat4.translation([1, 0, 0]), poseRevision: 1 });
  check(draw().near.startsWith('M45.000 70.000'), 'Editor navigation did not reproject guide');
  check(draw(200, 200).near.startsWith('M40.000 60.000'), 'Guide aspect did not follow viewport');
  camera.fieldOfView = 60;
  check(draw().near.startsWith('M47.113 61.547'), 'Live FOV change was ignored');

  camera.setLens({ projection: 'Orthographic', orthographicSize: 2, nearClip: -2, farClip: 4 });
  parent.setFromAngles(0, Math.PI / 2, 0);
  const box = draw();
  check(!box.rays && box.near.startsWith('M60.000 30.000') && box.far.startsWith('M30.000 30.000'),
    'Negative orthographic near plane or box depth');
  camera.orthographicSize = 1;
  check(draw().far.startsWith('M30.000 40.000'), 'Orthographic size change');
  camera.setLens({ projection: 'Perspective', nearClip: 1e-8, farClip: 6 });
  const extreme = draw();
  check(extreme.far.startsWith('M20.000 15.359') && !/NaN|Infinity/.test(Object.values(extreme).join('')),
    'Distant finite far plane was lost at extreme clip ratio');
}

export function verifyCamera(check) {
  verifyCameraGuide(check);
  const corner = projectPoint([-2, 2, 0, 2]);
  check(corner?.x === 0 && corner.y === 0, 'Top-left near corner');
  const opposite = projectPoint([2, -2, 2, 2]);
  check(opposite?.x === 100 && opposite.y === 100, 'Bottom-right far corner');
  check(!projectPoint([1, 0, 0, 1], 0.97), 'Handle edge margin');
  for (const point of [[0, 0, 0, -1], [0, 0, 0, 0], [0, 0, -0.1, 1], [0, 0, 2, 1],
    [2, 0, 0, 1], [0, -2, 0, 1], [NaN, 0, 0, 1], [0, 0, 0, Infinity]]) {
    check(!projectPoint(point), 'Invalid or hidden guide point');
  }
  check(projectSegment([-2, 0, 0, 1], [2, 0, 0, 1]) === 'M0.000 50.000L100.000 50.000',
    'Clip both horizontal edges');
  check(projectSegment([0, -2, 0, 1], [0, 2, 0, 1]) === 'M50.000 100.000L50.000 0.000',
    'Clip both vertical edges');
  check(projectSegment([-1, 0, -1, 1], [1, 0, 2, 1]) === 'M33.333 50.000L66.667 50.000',
    'WebGPU near and far clipping');
  check(projectSegment([0, 0, -2, -1], [1, 0, 1, 2]) === 'M83.333 50.000L75.000 50.000',
    'Clip behind-eye endpoint before perspective division');
  check(!projectSegment([0, 0, 2, 1], [1, 1, 2, 1])
    && !projectSegment([NaN, 0, 0, 1], [0, 0, 0, 1]), 'Reject hidden and invalid lines');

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

  const rig = new RenderNode();
  const child = new RenderNode();
  rig.addNode(child);
  rig.setPosition(1, 2, 3);
  rig.setScale(2, 3, 4);
  rig.setFromAngles(0, Math.PI / 2, 0);
  child.setPosition(1, 2, 3);
  child.setFromAngles(Math.PI / 4, 0, 0);
  child.setScale(0, -1, 3);
  const props = new CameraProps({ fieldOfView: 60 });
  const live = props.bind(child);
  const target = new RenderView();
  check(live.prepareView(target), 'Scene camera inactive');
  target.update(800, 400);
  const expected = mat4.rotationY(Math.PI / 2);
  mat4.rotateX(expected, Math.PI / 4, expected);
  mat4.setTranslation(expected, [13, 8, 1], expected);
  equal(target.cameraToWorld, expected, 'Camera inherited scale or lost parent rotation');
  equal(target.lens.matrix, mat4.perspective(Math.PI / 3, 2, 0.1, 1000), 'Scene perspective');
  const revision = target.revision;
  for (let i = 0; i < 30; i++) {
    live.prepareView(target);
    target.update(800, 400);
  }
  check(target.revision === revision, 'Unchanged scene camera updated matrices');
  rig.enabled = false;
  rig.setPosition(2, 2, 3);
  check(!live.prepareView(target) && target.poseRevision === 1, 'Disabled camera evaluated a pose');
  rig.enabled = true;
  live.setLens({ projection: 'Orthographic', nearClip: -2 });
  live.prepareView(target);
  target.update(800, 400);
  check(Math.abs(target.position[0] - 14) < 1e-5, 'Parent motion');
  equal(target.lens.matrix, mat4.ortho(-10, 10, -5, 5, -2, 1000), 'Scene orthographic half height');
  target.update(400, 400);
  equal(target.lens.matrix, mat4.ortho(-5, 5, -5, 5, -2, 1000), 'Scene aspect ratio');
  check(live.fieldOfView === 60 && props.nearClip.get() === 0.1 && !props.hasOverrides,
    'Lens switch discarded hidden settings or mutated authoring');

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
