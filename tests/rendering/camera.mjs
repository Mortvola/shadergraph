import { mat4, vec4 } from 'wgpu-matrix';
import { panScale } from '../../src/Renderer/Viewport';
import { CameraGuide } from '../../src/Scene/cameraGuide';
import { projectPoint, projectSegment } from '../../src/Scene/guideProjection';
import { projectSpotLightGuide } from '../../src/Scene/spotLightGuide';
import CameraProps from '../../src/Renderer/Properties/CameraProps';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import { CameraPoseConversion } from '../../src/Renderer/CameraPoseConversion';
import EditorCamera from '../../src/Renderer/Camera';
import { CameraUniforms, RenderView, SubmittedView } from '../../src/Renderer/RenderView';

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

function verifyPoseConversion(check) {
  const equal = (a, b, label) => check(a.every((v, i) => Math.abs(v - b[i]) < 1e-5), label);
  const root = new RenderNode();
  const parent = new RenderNode();
  const node = new RenderNode();
  root.addNode(parent);
  parent.addNode(node);
  root.setPosition(2, -1, 3);
  root.setScale(-2, 3, 1);
  root.setFromAngles(0.4, -1, 0.7);
  parent.setScale(1, 0.5, 2);
  parent.setFromAngles(-0.3, 1, 0.2);
  node.setScale(0, -2, 1);
  const runtime = new CameraProps({ fieldOfView: 65, nearClip: 0.2, farClip: 40 }).bind(node);
  const conversion = new CameraPoseConversion();
  const editor = new EditorCamera();
  const source = new RenderView();
  const target = new RenderView();
  editor.changeRotation(33, 12);
  for (const angles of [[0, 0, Math.PI], [Math.PI / 2, 0, 1], [-Math.PI / 2, 0, 0.3],
    [7, Math.PI / 2, -4], [1, -Math.PI / 2, 0.5], [0.5, 2.5, 6.4]]) {
    const pose = mat4.translation([1, 2, -3]);
    mat4.rotateX(pose, angles[0], pose);
    mat4.rotateY(pose, angles[1], pose);
    mat4.rotateZ(pose, angles[2], pose);
    const world = { cameraToWorld: pose, poseRevision: 1 };
    const near = { angles: angles.map(v => v + 0.01), translate: [0, 0, 0] };
    const direct = conversion.toLocal(world, null, near);
    const restored = new RenderNode();
    restored.setFromAngles(...direct.rotate);
    equal(restored.transform.slice(0, 12), pose, 'Reconstructed XYZ rotation');
    check(direct.rotate.every((v, i) => Math.abs(v - angles[i]) < 0.02), 'Nearest equivalent XYZ angles');
    const local = conversion.toLocal(world, parent);
    node.setPosition(...local.translate);
    node.setFromAngles(...local.rotate);
    runtime.evaluateView(source);
    equal(source.cameraToWorld, pose, 'Rigid pose under rotated, mirrored and scaled ancestors');
    editor.moveDirection[0] = editor.currentVelocity[0] = 1;
    editor.moveCameraTo = vec4.create(10, 10, 10, 1);
    editor.matchPose(source);
    const revision = editor.poseRevision;
    for (let i = 0; i < 30; i++) editor.updatePosition(1 / 60, i);
    check(editor.poseRevision === revision && editor.rotateX === 337 && editor.finalRotateY === 33,
      'Matching changed preferences or left movement active');
    equal(editor.cameraToWorld, pose, 'Editor lost roll or vertical pose');
    editor.setRotatePoint(vec4.create(2, 1, 0, 1));
    editor.changeRotation(0, 0);
    equal(editor.cameraToWorld, pose, 'Changing pivot moved the camera');
    editor.changeRotation(0.001, 0.001);
    check(editor.cameraToWorld.every((v, i) => Math.abs(v - pose[i]) < 0.001), 'First navigation jumped');
    editor.changeRotation(-0.001, -0.001);
    for (let i = 0; i < 30; i++) {
      const edit = conversion.toLocal(editor, parent, node);
      node.setPosition(...edit.translate);
      node.setFromAngles(...edit.rotate);
      runtime.evaluateView(source);
      editor.matchPose(source);
    }
    equal(editor.cameraToWorld, pose, 'Repeated conversion drift');
  }
  target.lens.matchLens(source.captureLens());
  source.update(400, 200);
  target.update(800, 400);
  equal(target.lens.matrix, source.lens.matrix, 'Perspective snapshot');
  source.lens.mode = 'Orthographic';
  source.setViewportPixelSize(800, 399.8);
  source.update(1600, 800);
  target.lens.matchLens(source.captureLens());
  target.update(1200, 600);
  equal(target.lens.matrix, source.lens.matrix, 'Pixel grid snapshot after resize');
  runtime.setLens({ projection: 'Orthographic', nearClip: -3, farClip: 10, orthographicSize: 7 });
  runtime.evaluateView(source);
  source.update(400, 200);
  target.lens.matchLens(source.captureLens());
  target.update(320, 160);
  equal(target.lens.matrix, source.lens.matrix, 'Authored orthographic snapshot');
  check(target.lens.verticalFov === 65, 'Matching changed the inactive field of view');
  editor.changeRotation(24, -10);
  const beforePivot = mat4.copy(editor.cameraToWorld);
  editor.setRotatePoint(vec4.create(1, 4, 0, 1));
  editor.changeRotation(0, 0);
  equal(editor.cameraToWorld, beforePivot, 'Rebasing a completed orbit changed the pose');
  const invalid = mat4.identity();
  invalid[12] = Infinity;
  let invalidRejected = false;
  try { conversion.toLocal({ cameraToWorld: invalid }, null); }
  catch (error) { invalidRejected = error instanceof RangeError; }
  check(invalidRejected, 'Accepted a nonfinite pose');
  root.setScale(1, 0, 1);
  runtime.evaluateView(source);
  editor.matchPose(source);
  let rejected = false;
  try { conversion.toLocal(editor, parent); } catch (error) { rejected = error instanceof RangeError; }
  check(rejected, 'Accepted a singular ancestor');
}

export function verifyCamera(check) {
  verifyPoseConversion(check);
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
  const uniforms = new CameraUniforms();
  const writes = [];
  const queue = { writeBuffer(slot, offset, values) { writes.push([slot, ...values]); } };
  const buffers = [0, 1, 2, 3, 4];
  uniforms.upload(queue, buffers, target);
  check(!target.linearHDR && writes[3][4] === 0, 'Old camera must use Legacy');
  writes.length = 0;
  live.colorPipeline = 'Linear HDR';
  for (let i = 0; i < 3; i++) {
    live.prepareView(target);
    target.update(800, 400);
    uniforms.upload(queue, buffers, target);
  }
  check(writes.length === 1 && writes[0][0] === 3 && writes[0][4] === 1 && target.revision === revision,
    'Stationary color change should only upload the camera frame once');
  writes.length = 0;
  live.exposureEV = -2;
  for (let i = 0; i < 3; i++) {
    live.prepareView(target);
    uniforms.upload(queue, buffers, target);
  }
  check(writes.length === 1 && writes[0][0] === 3 && writes[0][4] === 0.25
    && props.exposureEV.get() === 0 && target.revision === revision, 'Exposure dirty tracking');
  writes.length = 0;
  live.toneMapping = 'Reinhard Shoulder';
  live.prepareView(target);
  target.update(800, 400);
  uniforms.upload(queue, buffers, target);
  check(target.toneMapping === 'Reinhard Shoulder' && !writes.length && target.revision === revision,
    'Tone mapping should only switch the composite');
  check(target.linearHDR && props.colorPipeline.get() === 'Legacy' && !props.hasOverrides, 'Runtime changed authoring');
  const revisionBeforeMeter = target.exposureRevision;
  live.exposureMode = 'Automatic';
  live.whiteBalanceK = 3000;
  live.tint = 5;
  live.prepareView(target);
  target.update(800, 400);
  uniforms.upload(queue, buffers, target);
  check(target.automaticExposure && target.exposureRevision !== revisionBeforeMeter, 'Automatic exposure switch');
  check(target.whiteBalanceK === 3000 && target.tint === 5 && !writes.length && target.revision === revision,
    'White balance dirtied scene uniforms or projection');
  target.setPose(live);
  check(!target.automaticExposure, 'A pose alone should not enable automatic exposure');
  check(target.whiteBalanceK === 6500 && target.tint === 0, 'Pose inherited white balance');
  check(!target.linearHDR && target.toneMapping === 'None', 'A pose alone should not transfer camera processing');
  live.colorPipeline = 'Legacy';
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

  const orbit = new EditorCamera();
  orbit.changeRotation(90, 12);
  const beforePan = orbit.cameraToWorld.slice();
  orbit.pan(2, 3);
  equal(orbit.finalTranslate, [0, 3, -2], 'Pan did not move the pivot along heading and world height');
  equal(orbit.cameraToWorld.slice(0, 12), beforePan, 'Pan changed orientation');
  equal(orbit.cameraToWorld.slice(12), [beforePan[12], beforePan[13] + 3, beforePan[14] - 2, 1],
    'Camera and pivot did not move together');
  orbit.changeRotation(40, 10);
  equal(mat4.translate(orbit.cameraToWorld, [0, 0, -orbit.offset]).slice(12, 15), orbit.finalTranslate,
    'Next orbit did not stay centered on the new pivot');
  const shot = orbit.cameraToWorld.slice();
  const surface = vec4.transformMat4(vec4.create(1, 2, -3, 1), shot);
  check(orbit.focusPoint(surface, false) && Math.abs(orbit.offset - 3) < 1e-5, 'Focus used off-axis distance');
  equal(orbit.cameraToWorld.slice(0, 12), shot, 'Focus changed view orientation');
  equal(orbit.finalTranslate, surface, 'Focus missed the world-space surface');
  orbit.changeRotation(-15, 30);
  equal(mat4.translate(orbit.cameraToWorld, [0, 0, -orbit.offset]).slice(12, 15), surface,
    'Orbit lost the selected surface');
  const behind = vec4.transformMat4(vec4.create(-1, 2, 4, 1), orbit.cameraToWorld);
  check(!orbit.focusPoint(behind, false), 'Perspective view accepted a point behind the camera');
  check(orbit.focusPoint(behind, true) && orbit.offset > 0, 'Orthographic grid rejected visible negative depth');
  equal(mat4.translate(orbit.cameraToWorld, [0, 0, -orbit.offset]).slice(12, 15), behind,
    'Orthographic focus did not recenter');

  const perspective = { projection: 'Perspective', fieldOfView: 90 };
  check(Math.abs(panScale(perspective, 200, 10) - 0.1) < 1e-6
    && Math.abs(panScale(perspective, 200, 5) - 0.05) < 1e-6
    && panScale({ projection: 'Orthographic', orthographicSize: 5 }, 200, 10) === 0.05,
  'Pan sensitivity did not follow zoom or orthographic framing');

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
