// World-space one-bounce experiment. Store separate plaster, wood and
// adjoining-room contributions so a blocked opening can be tested in isolation.
export function kernel(room) {
  const vec = v => 'vec3f(' + v.map(n => n.toFixed(6)).join(',') + ')';
  const [seatMin, seatMax] = room.bench;
  return /* wgsl */`
const size = vec2f(${room.width}, ${room.depth});
const lamp = ${vec(room.lamp)};
const slope = (3.2004 - 2.4384) / size.x;
const panel = vec2f(${room.partition});
struct Parameters {
  mode: u32, rays: u32, phase: f32, sealed: u32,
  height: f32, offset: f32, path: u32, jitter: u32
}
@group(0) @binding(0) var<uniform> p: Parameters;
@group(0) @binding(1) var field: texture_3d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var output: texture_storage_3d<rgba16float, write>;

fn boxHit(o: vec3f, d: vec3f, lo: vec3f, hi: vec3f) -> vec4f {
  let inv = select(vec3f(-1.), vec3f(1.), d >= vec3f(0.)) / max(abs(d), vec3f(0.000001));
  let a = (lo-o)*inv;
  let b = (hi-o)*inv;
  let start = min(a,b);
  let end = max(a,b);
  let t = max(max(start.x,start.y),start.z);
  if min(min(end.x,end.y),end.z) <= max(0.,t) { return vec4f(0.,0.,0.,100.); }
  let n = select(vec3f(0.), -sign(d), start == vec3f(t));
  return vec4f(n, max(0.,t));
}

fn furniture(o: vec3f, d: vec3f) -> vec4f {
  let piano = boxHit(o,d,${vec(room.piano[0])},${vec(room.piano[1])});
  let sofa = boxHit(o,d,${vec(room.sofa[0])},${vec(room.sofa[1])});
  let seat = boxHit(o,d,${vec([seatMin[0], seatMax[1]-0.08, seatMin[2]])},${vec(seatMax)});
  let near = select(piano,sofa,sofa.w < piano.w);
  return select(near,seat,seat.w < near.w);
}

fn trace(o: vec3f, d: vec3f) -> vec3f {
  // The exterior is a controlled warm source beyond the partition.
  if o.x < 0. { return vec3f(0.,0.,2.); }
  let wall = (select(vec2f(0.), size, d.xz > vec2f(0.))-o.xz)
    / select(d.xz, vec2f(0.000001), abs(d.xz)<vec2f(0.000001));
  let roof = (3.2004-o.y-slope*o.x) / max(0.000001,d.y+slope*d.x);
  var dist = min(roof,min(wall.x,wall.y));
  var n = normalize(vec3f(-slope,-1.,0.));
  if dist == wall.x { n = vec3f(-sign(d.x),0.,0.); }
  if dist == wall.y { n = vec3f(0.,0.,-sign(d.z)); }
  let solid = furniture(o,d);
  let wood = solid.w < dist;
  if wood { dist = solid.w; n = solid.xyz; }
  if dist <= 0. { return vec3f(0.); }
  let hit = o + d * dist;
  let passage = hit.z > panel.y && (p.sealed & 1u) == 0u;
  let gap = hit.z <= panel.y && hit.y > panel.x && (p.sealed & 2u) == 0u;
  if !wood && dist == wall.x && d.x < 0. && (passage || gap) {
    return vec3f(0.,0.,2.);
  }
  let delta = lamp-hit;
  let len = length(delta);
  let l = delta/len;
  let cosine = dot(n,l);
  if cosine <= 0. || furniture(hit+n*0.001,l).w < len { return vec3f(0.); }
  let flux = 1800. / (4.*3.14159265*3.14159265);
  let bounce = flux * cosine / max(len*len,0.165*0.165);
  return select(vec3f(bounce,0.,0.),vec3f(0.,bounce,0.),wood);
}

fn integrate(o: vec3f) -> vec3f {
  var rotation = p.phase;
  if p.jitter == 1u {
    // Decorrelate neighboring runtime estimates in world space.
    let key = floor(o.xz*512.);
    rotation += 6.2831853*fract(52.982*fract(dot(key,vec2f(0.06711056,0.00583715))));
  }
  var sum = vec3f(0.);
  for (var i=0u; i<p.rays; i++) {
    let u = (f32(i)+0.5)/f32(p.rays);
    let phi = f32(i)*2.39996323 + rotation;
    let r = sqrt(u);
    sum += trace(o,vec3f(r*cos(phi),sqrt(1.-u),r*sin(phi)));
  }
  return sum/f32(p.rays);
}

@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(output);
  if any(id >= dims) { return; }
  let uv = (vec2f(id.xy)+0.5)/vec2f(dims.xy);
  var xz = uv*size;
  var h = p.height;
  if p.path == 1u {
    xz = vec2f(${(room.table[0][0]+room.table[1][0])/2}+uv.x*0.15,
      ${room.table[0][2]}+uv.y*${room.table[1][2]-room.table[0][2]});
  }
  var result: vec3f;
  if p.mode == 0u {
    h += f32(id.z)*2.40 / max(1.,f32(dims.z)-1.);
    result = integrate(vec3f(xz.x+p.offset,h,xz.y));
  } else {
    let count = f32(textureDimensions(field).z);
    let coord = vec3f((xz-vec2f(p.offset,0.))/size, ((h-0.01)*(count-1.)/2.40+0.5)/count);
    result = textureSampleLevel(field,linearSampler,coord,0.).xyz;
  }
  textureStore(output,id,vec4f(result,1.));
}
`;
}
