#version 300 es
precision highp float;
uniform vec2 uViewport;
uniform vec2 uCenter;
uniform vec2 uEarthCenter;
uniform float uRadius;
uniform float uEarthRadius;
uniform float uTime;
uniform float uStage;
uniform float uTravel;
uniform float uMix;
uniform float uView;
uniform float uQuality;
uniform int uMode;
uniform sampler2D uGalaxy;
uniform sampler2D uSolar;
uniform sampler2D uGlobe;
uniform sampler2D uClouds;
uniform vec4 uMaps;
out vec4 fragment;

float hgHash(vec2 p) {
  vec3 a = fract(vec3(p.xyx) * .1031);
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}

float hgNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hgHash(i), hgHash(i + vec2(1, 0)), w.x),
    mix(hgHash(i + vec2(0, 1)), hgHash(i + 1.0), w.x), w.y);
}

mat2 hgRotate(float a) {
  float s = sin(a), c = cos(a);
  return mat2(c, s, -s, c);
}

vec3 hgStarsLayer(vec2 p, float density, float gate, float brightness) {
  vec2 g = p * density;
  vec2 id = floor(g);
  float random = hgHash(id + 11.7);
  if (random < gate) return vec3(0.0);
  vec2 center = vec2(hgHash(id + 4.1), hgHash(id + 36.1)) * .70 + .15;
  vec2 q = fract(g) - center;
  float b = (random - gate) / (1.0 - gate);
  float radius = mix(.025, .087, b * b);
  float distance = dot(q, q) / (radius * radius);
  float spark = exp(-distance * 3.2) + .07 * exp(-distance * .28);
  vec3 color = mix(vec3(.51,.69,1.06), vec3(1.04,.76,.48), hgHash(id + 22.2));
  return color * spark * (brightness * (.32 + .68 * b));
}

vec3 starsAt(vec2 uv) {
  vec2 p = uv * vec2(uViewport.x / uViewport.y, 1.0);
  vec2 field = hgRotate(-.45) * ((uv - .5) * vec2(uViewport.x/uViewport.y, 1.0));
  vec2 atlas = vec2(.49,.50) + field * vec2(.255,.51) + vec2(.022*uMix+.011*uStage,0);
  vec3 dust = texture(uGalaxy, vec2(fract(atlas.x), clamp(atlas.y,.002,.998))).rgb;
  float depth = mix(.25,.76,smoothstep(.14,.78,uv.x));
  vec3 sky = vec3(.006,.010,.022) + pow(dust,vec3(1.55))*vec3(.60,.68,.91)*depth*uMaps.x;
  return sky + hgStarsLayer(p + .57,103.0,.90,.46) + hgStarsLayer(p - .31,44.0,.91,1.38);
}

vec4 shadeSun(vec2 p, float time) {
  float r = length(p);
  if (r > 2.65) return vec4(0);
  float mu = sqrt(max(0.0,1.0-r*r));
  float edge = max(.001,fwidth(r));
  float disk = 1.0-smoothstep(1.0-edge,1.0+edge,r);
  // Reproject a small libration of the visible hemisphere. Outside the limb,
  // the same observation supplies the magnetic loops and plumes.
  vec2 photo = p;
  photo.x += mu*.048*sin(time*.065);
  photo += .0025*mu*vec2(sin(13.0*p.y+time*.24),cos(17.0*p.x-time*.19));
  vec3 aia = texture(uSolar,clamp(.5+.385*photo,0.0,1.0)).rgb;
  float flux = dot(aia,vec3(.62,.35,.03));
  float grain = hgNoise(p*65.0+time*.035);
  flux = mix(disk*(.58+.28*grain), flux, uMaps.y);
  vec3 plasma = vec3(2.6,.83,.14)*pow(flux,1.28) + vec3(2.4,1.5,.54)*pow(flux,3.2);
  float angle = atan(p.y,p.x);
  float height = max(0.0,r-1.0);
  float streamer = .6+.4*hgNoise(vec2(cos(angle),sin(angle))*13.0+time*.018);
  vec3 corona = vec3(.24,.088,.027)*streamer*exp(-6.0*height);
  return vec4(plasma+corona*(1.0-disk),disk);
}

// Units G = c = M = 1. u is inverse Schwarzschild radius and phi is the
// unwrapped angle in the photon's orbital plane. No lookup maps are used.
const float bhPi = 3.141592653589793;
const float bhCritical = 5.196152423;

vec3 bhSky(vec2 uv, vec2 axis, float radialPixels, float bend) {
    float focal = clamp(3.4 * uRadius, 0.17 * uViewport.y, 0.60 * uViewport.y);
    float theta = atan(radialPixels / focal);
    vec3 flatDir = vec3(axis * sin(theta), cos(theta));
    vec3 escaped = vec3(axis * sin(theta - bend), cos(theta - bend));
    vec2 flatAngles = vec2(atan(flatDir.x, flatDir.z), asin(clamp(flatDir.y, -1.0, 1.0)));
    vec2 skyAngles = vec2(atan(escaped.x, escaped.z), asin(clamp(escaped.y, -1.0, 1.0)));
    return starsAt(uv + (skyAngles - flatAngles) * focal / uViewport);
}

float bhHash(vec2 cell) {
    vec3 a = fract(cell.xyx * vec3(0.1031, 0.1030, 0.0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
}

// Wrap the azimuthal lattice so shear carries filaments through a full orbit.
float bhTurbulence(float radial, float angle, float cells) {
    vec2 q = vec2(radial, angle * cells / (2.0 * bhPi));
    vec2 cell = floor(q), f = fract(q);
    float y0 = mod(cell.y, cells), y1 = mod(cell.y+1.0, cells);
    f = f*f*(3.0-2.0*f);
    return mix(mix(bhHash(vec2(cell.x,y0)), bhHash(vec2(cell.x+1.0,y0)), f.x),
               mix(bhHash(vec2(cell.x,y1)), bhHash(vec2(cell.x+1.0,y1)), f.x), f.y);
}

void bhDisk(float invR, float hitPhi, vec2 eDisk, vec2 tilt, float impact,
            float t, float footprint, inout vec3 light, inout float transmission) {
    if (invR <= 0.025 || invR >= 0.168) return;
    float r = 1.0 / invR;
    float inner = smoothstep(6.0, 7.4, r);
    float outer = 1.0 - smoothstep(23.0, 39.0, r);
    float disk = inner * outer;
    if (disk < 0.001) return;
    float cs = cos(hitPhi), sn = sin(hitPhi);
    float az = atan(tilt.x * sn * eDisk.y - tilt.y * cs, sn * eDisk.x);
    float lr = log(r);
    float orbital = inversesqrt(r*r*r);
    float phase = az - t * 3.0 * orbital;
    float spiral = 2.0 * phase + 5.8 * lr;
    float eddies = sin(3.0 * phase - 6.5 * lr + 0.7 * sin(spiral));
    float clouds = bhTurbulence(7.0*lr, phase+2.2*lr, 9.0);
    float filaments = bhTurbulence(38.0*lr+clouds, phase+1.1*lr, 17.0);
    float warp = 1.25 * sin(spiral) + 0.75 * eddies + 1.8 * clouds;
    float broad = 0.5 + 0.5 * sin(16.0 * lr + warp);
    float middle = sin(40.0 * lr + 1.8 * warp + 0.6 * sin(phase+lr));
    float fine = sin(93.0 * lr + 3.6 * warp + 1.3 * middle);
    float detail = 1.0 - smoothstep(0.022, 0.12, footprint);
    float density = (0.53 + 0.70 * clouds) * (0.66 + 0.29 * broad + 0.12 * eddies)
                  + detail * (0.12 * middle + 0.07 * fine + 0.28 * (filaments - 0.5));
    // g = 1 / [u^t (1 - Omega lambda)] for a circular Keplerian emitter.
    float g = sqrt(1.0 - 3.0 * invR) / max(0.32, 1.0 + orbital * impact * tilt.y * eDisk.x);
    float heat = min(1.65, pow(8.0 * invR, 0.72) * g);
    vec3 ember = vec3(.88,.113,.038);
    vec3 gold = vec3(1.0, 0.52, 0.18);
    vec3 cream = vec3(1.05,.90,.76);
    vec3 hue = mix(ember, gold, smoothstep(0.28, 0.80, heat));
    hue = mix(hue, cream, smoothstep(0.65, 1.39, heat));
    float innerHeat = pow(max(0.0, 1.0-sqrt(6.0*invR)),.55);
    float knots = bhTurbulence(58.0*lr+2.6*clouds,phase+.9*lr,29.0);
    float flux = 6.2 * innerHeat * pow(9.2*invR,1.92) * g*g*g
               * max(.12,density + detail*.48*(knots-.5));
    float opacity = disk * (0.82 + 0.15 * density);
    light += transmission * opacity * flux * hue;
    transmission *= 1.0 - clamp(opacity, 0.0, 0.988);
}

vec3 rayBlackHole(vec2 p, vec2 uv, float time, float view) {
    float radius = length(p);
    vec2 axis = p / max(radius, 0.0001);
    float b = max(0.012, bhCritical * radius);
    // Outside the luminous disk, use the asymptotic Schwarzschild deflection.
    if (radius > 8.1) {
        float ib = 1.0/b;
        float bend = ib * (4.0 + ib * (11.78097245 + ib * 42.666667));
        return bhSky(uv, axis, radius*uRadius, bend);
    }
    float roll = -.21 + .18 * view;
    vec2 line = vec2(cos(roll), sin(roll));
    vec2 eDisk = vec2(dot(axis, line), dot(axis, vec2(-line.y, line.x)));
    float mu = mix(.205, .075, view);
    vec2 tilt = vec2(mu, sqrt(1.0 - mu * mu));
    float nextHit = atan(mu, -eDisk.y * tilt.y);
    float h = 0.14, phi = 0.0, u = 0.0, v = 1.0/b;
    float trans = 1.0;
    vec3 light = vec3(0.0);
    float footprint = 1.0 / max(uRadius * max(abs(radius-1.0), 0.009), 1.0);
    for (int i=0; i<78; ++i) {
        // Fourth-order Runge-Kutta for u'' = 3u^2 - u. Eliminating the
        // radial time coordinate leaves crossings at known orbital angles.
        float a1 = u * (3.0*u - 1.0);
        float um = u + (0.5*h)*v;
        float a2 = um * (3.0*um - 1.0);
        float un = um + (0.25*h*h)*a1;
        float a3 = un * (3.0*un - 1.0);
        float ue = u + h*v + (0.5*h*h)*a2;
        float a4 = ue * (3.0*ue - 1.0);
        float nu = u + h*v + (h*h/6.0) * (a1+a2+a3);
        float nv = v + (h/6.0) * (a1+2.0*a2+2.0*a3+a4);
        if (nextHit <= phi+h) {
            float f = clamp((nextHit-phi)/h, 0.0, 1.0);
            float uh = mix(u, nu, f) - 0.5*h*h*f*(1.0-f)*a2;
            bhDisk(uh, nextHit, eDisk, tilt, b, time, footprint, light, trans);
            nextHit += bhPi;
        }
        if (nu >= 0.5 || trans < 0.004) break;
        if (nu <= 0.0) {
            float exitPhi = phi + h*u/max(u-nu, 1e-12);
            light += trans * bhSky(uv, axis, radius*uRadius, exitPhi-bhPi);
            break;
        }
        phi += h;
        u = nu;
        v = nv;
    }
    return light;
}

// Globe normals use y-up latitude and east-positive longitude.
const float pnPi = 3.14159265359;
const vec3 pnLight = vec3(-.835,.349,.426);

float pnHash(vec3 p) {
  p = fract(p * vec3(.1031, .1059, .0973));
  p += dot(p, p.yxz + 19.19);
  return fract((p.x + p.y) * p.z);
}

float pnNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(pnHash(i), pnHash(i + vec3(1,0,0)), f.x);
  float b = mix(pnHash(i + vec3(0,1,0)), pnHash(i + vec3(1,1,0)), f.x);
  float c = mix(pnHash(i + vec3(0,0,1)), pnHash(i + vec3(1,0,1)), f.x);
  float d = mix(pnHash(i + vec3(0,1,1)), pnHash(i + vec3(1,1,1)), f.x);
  return mix(mix(a,b,f.y), mix(c,d,f.y), f.z);
}

float pnRough(vec3 p) {
  return pnNoise(p) * .61 + pnNoise(p * 2.07 + vec3(17.0,5.0,11.0)) * .27
    + pnNoise(p * 4.19 + vec3(4.0,23.0,7.0)) * .12;
}

vec3 pnWorld(vec3 n, float longitude, float pitch) {
  n.yz = mat2(cos(pitch),-sin(pitch),sin(pitch),cos(pitch)) * n.yz;
  n.xz = mat2(cos(longitude),-sin(longitude),sin(longitude),cos(longitude)) * n.xz;
  return n;
}

float pnEllipse(vec2 q, vec2 center, vec2 axes) {
  return (length((q-center)/axes)-1.0)*min(axes.x,axes.y);
}

vec4 shadeEarth(vec2 p, float time) {
  float rr = dot(p,p);
  if (rr >= 1.36) return vec4(0);
  float radial = sqrt(rr);
  float rim = 1.0 - smoothstep(1.0,1.014,radial);
  float facing = max(0.0,1.0-rr);
  vec3 n = vec3(p,sqrt(facing));
  float incidence = dot(normalize(n),pnLight);
  float day = max(0.0,incidence);
  float twilight = smoothstep(-.18,.27,incidence);
  float limb = exp(-abs(radial-1.0)*106.0);
  vec3 haze = vec3(.09,.42,.92)*limb*(.045+.81*twilight);
  if (radial >= 1.0) return vec4(haze,rim);
  vec3 world = pnWorld(n, .29+.006*time, .25);
  vec2 map = vec2(.5+atan(world.x,world.z)/(2.0*pnPi), .5+asin(clamp(world.y,-1.0,1.0))/pnPi);
  vec3 albedo = mix(vec3(.06,.19,.37),texture(uGlobe,map).rgb,uMaps.z);
  float ocean = smoothstep(.02,.16,albedo.b-albedo.r);
  vec2 vapor = map+vec2(time*.00018,0);
  float cloud = texture(uClouds,vapor).r*uMaps.w;
  float shadow = texture(uClouds,vapor+vec2(.0016,-.0015)).r*uMaps.w;
  vec3 ground = pow(albedo,vec3(1.55))*(1.0-.32*shadow);
  vec3 lit = mix(ground,vec3(.86,.92,.98),.8*cloud);
  lit *= .036+1.65*pow(day,.72);
  float glare = pow(max(0.0,dot(n,normalize(pnLight+vec3(0,0,1)))),65.0);
  lit += vec3(.77,.84,.91)*glare*ocean*(1.0-cloud);
  lit += vec3(.045,.19,.46)*pow(1.0-n.z,3.5)*twilight;
  return vec4(lit*rim+haze,rim);
}

vec2 pnCrater(vec2 q, float count) {
  vec2 base = floor(q * count);
  vec2 cell = fract(q * count);
  float best = 3.0;
  vec2 away = vec2(0);
  for (int x = -1; x <= 1; ++x) {
    for (int y = -1; y <= 1; ++y) {
      vec2 offset = vec2(float(x),float(y));
      vec2 k = base + offset;
      vec2 point = vec2(pnHash(vec3(k,3)),pnHash(vec3(k,7)));
      vec2 delta = offset + .17 + .65 * point - cell;
      float d = length(delta) / (.11 + .35 * point.y);
      d += smoothstep(.11,.29,point.x) * -.08 + (1.0-smoothstep(.07,.16,point.x)) * 2.0;
      if (d < best) {
        best = d;
        away = delta;
      }
    }
  }
  float lip = smoothstep(.67,.94,best) * (1.0-smoothstep(.96,1.19,best));
  float pit = 1.0 - smoothstep(.29,.85,best);
  float slope = dot(normalize(away + 1e-4),vec2(-.83,.56));
  return vec2(lip * (.09 + .20 * slope) - pit * (.14 + .17 * slope),lip);
}

vec4 shadeMoon(vec2 p, float time) {
  float rr = dot(p,p);
  if (rr >= 1.012) return vec4(0);
  float a = 1.0 - smoothstep(1.0,1.012,rr);
  vec3 n = vec3(p,sqrt(max(0.0,1.0-rr)));
  vec3 world = pnWorld(normalize(n),.3 + time * .0023,.13);
  float relief = pnRough(world * 16.0 + 38.0);
  float grains = pnRough(world * 68.0 + vec3(29.0,0.0,11.0));
  vec2 map = vec2(atan(world.x,world.z),asin(clamp(world.y,-1.0,1.0)));
  float basin = pnEllipse(map,vec2(-.29,.39),vec2(.49,.38));
  basin = min(basin,pnEllipse(map,vec2(.36,.15),vec2(.29,.46)));
  basin = min(basin,pnEllipse(map,vec2(-.50,-.29),vec2(.35,.28)));
  float maria = 1.0 - smoothstep(-.07,.03,basin + (relief-.5)*.28 + (grains-.5)*.03);
  vec2 impacts = pnCrater(map + vec2(.36,.29),6.0);
  vec2 small = pnCrater(map + vec2(.13,.54),24.0);
  float albedo = clamp(.45 + .25 * relief + .12 * grains - .24 * maria + impacts.x + small.x*.31,.06,.95);
  float phase = dot(n,vec3(-.74,.32,.602));
  float light = max(phase,0.0) * .97 + .015;
  float bounce = max(0.0,-phase) * .026;
  vec3 rock = mix(vec3(.68,.73,.81),vec3(.94,.89,.79), .36 + .21*relief);
  return vec4(rock * albedo * (light+bounce) * a, a);
}

vec3 hgOver(vec3 sky, vec4 object) {
  return sky * (1.0 - object.a) + object.rgb;
}

vec3 hgOrbit(vec2 screen, vec2 skyUv, float stage) {
  vec2 p = (screen - uEarthCenter) / uEarthRadius;
  vec3 result = starsAt(skyUv + vec2(stage * .011,0));
  float available = uViewport.x - uEarthCenter.x;
  float side = available < 1.56 * uEarthRadius ? -1.0 : 1.0;
  float phase = sin(uTime * .13 + stage * .8);
  float moonRadius = .152-stage*.022;
  vec2 moon = uEarthCenter+uEarthRadius*vec2(side*(1.46+phase*.09),.67+stage*.10);
  moon = clamp(moon,vec2(1.2*moonRadius*uEarthRadius),uViewport-1.2*moonRadius*uEarthRadius);
  vec2 moonP = (screen-moon)/(moonRadius*uEarthRadius);
  result = hgOver(result, shadeMoon(moonP, uTime));
  return hgOver(result, shadeEarth(p, uTime + 1.9 * stage));
}

float hgPulse(float distance, float thickness) {
  float scal = distance / thickness;
  return exp(-min(scal * scal, 50.0));
}

// A continuous widening shadow carries the lens past the camera. The cut
// to Earth occurs in occultation, then exposure returns on the orbital shot.
vec3 hgCrossing(vec2 screen, vec2 uv, vec2 p) {
  float f = uTravel;
  if (f < .59) {
    float approach = smoothstep(0.0,.58,f);
    vec3 disk = rayBlackHole(hgRotate(.23*approach)*p,uv,uTime,approach);
    float shutter = 1.0-smoothstep(.42,.59,f);
    return disk*shutter*mix(vec3(1),vec3(1.0,.70,.48),approach);
  }
  float arrival = smoothstep(.59,1.0,f);
  float coast = 1.0-arrival;
  vec2 orbit = uEarthCenter+(screen-uEarthCenter)*(1.0+.54*coast)
             + vec2(.064,-.037)*uViewport*coast;
  return hgOrbit(orbit,orbit/uViewport,0.0)*arrival;
}

void main() {
  vec2 screen = gl_FragCoord.xy, uv = screen / uViewport;
  vec2 p = (screen - uCenter) / uRadius;
  vec3 light;
  if (uMode == 2) {
    light = hgOrbit(screen, uv, uStage);
  } else if (uMode == 1) {
    light = hgCrossing(screen, uv, p);
  } else {
    vec3 sky = starsAt(uv);
    float blend = smoothstep(.18,.83,uMix);
    if (blend < .999) {
      float halo = hgPulse(length(p),3.3) * .051;
      light = hgOver(sky + halo * vec3(1.2,.24,.095), shadeSun(p,uTime));
    } else {
      light = sky;
    }
    if (blend > .001) {
      light = mix(light, rayBlackHole(p,uv,uTime,uView),blend);
    }
  }
  vec3 displayColor = pow(vec3(1.0) - exp(-max(light, 0.0) * 1.19),vec3(.77));
  fragment = vec4(displayColor,1.0);
}
