(() => {
  const canvas = document.querySelector('.stage .cosmos');
  const story = canvas.closest('.story');

  const scenes = [...document.querySelectorAll('[data-scene]')];
  const nav = [...document.querySelectorAll('.site-bar nav a')];
  const header = document.querySelector('.site-bar');
  const toggle = header.querySelector('.reading-toggle');
  const index = document.getElementById('site-index');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width: 48rem)');
  const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
  const mix = (a, b, amount) => a + (b - a) * amount;
  const ease = amount => amount * amount * (3 - 2 * amount);
  let width = 0;
  let height = 0;
  let points = [];
  let indexPoint = 0;
  let target = 0;
  let shown = 0;
  let lastTime = 0;
  let frame = 0;
  let active = -1;
  let enabled = false;
  let viewOverride = null;
  let flight = null;
  let lastTextProgress = -1;
  let lastRender = 0;

  function resize() {
    if (!enabled) return;
    const box = canvas.parentElement.getBoundingClientRect();
    width = box.width;
    height = box.height;
    if (width <= 0 || height <= 0) return;
    resizeArt();
    const bar = header.getBoundingClientRect().height;
    points = scenes.map(scene => scene.getBoundingClientRect().top + scrollY - bar);
    indexPoint = index.getBoundingClientRect().top + scrollY - bar;
    update(true);
  }

  function update(jump = false) {
    if (!enabled || points.length === 0 || document.hidden) return;
    const position = scrollY;
    let segment = 0;
    while (segment < points.length - 1 && position >= points[segment + 1]) segment += 1;
    const length = points[segment + 1] - points[segment];
    target = segment + (length > 0 ? clamp((position - points[segment]) / length) : 0);
    const next = position >= indexPoint - 24 ? 3 : Math.round(target) - 1;
    if (next !== active) {
      active = next;
      nav.forEach((link, number) => number === active ? link.setAttribute('aria-current', 'location') : link.removeAttribute('aria-current'));
    }
    if (jump) shown = target;
    if (!frame) {
      lastTime = 0;
      frame = requestAnimationFrame(tick);
    }
  }

  function flightView(now) {
    if (!flight) return shown;
    if (flight.start === null) return 1.045;
    const elapsed = (now - flight.start) / 2380;
    if (elapsed >= 1 || Math.abs(target - flight.destination) > .20) {
      flight = null;
      return shown;
    }
    if (elapsed <= .86) return mix(1.045, 2, clamp(elapsed / .86));
    return mix(2, flight.destination, fadeBetween(.86, 1, elapsed));
  }

  function tick(now) {
    frame = 0;
    if (!enabled || document.hidden) return;
    const dt = lastTime ? Math.min(now - lastTime, 48) : 16;
    lastTime = now;
    shown += (target - shown) * (1 - Math.exp(-dt / 90));
    if (Math.abs(shown - target) < .0015) shown = target;

    if (shown !== lastTextProgress) {
      lastTextProgress = shown;
      for (let i = 0; i < scenes.length; i++) {
        const entry = ease(clamp((shown - i + .57) / .57));
        scenes[i].style.setProperty('--rise', ((1 - entry) * 24) + 'px');
        scenes[i].style.setProperty('--incoming', (.61 + .39 * entry).toFixed(3));
      }
    }

    const inStory = scrollY < indexPoint - 7;
    if (inStory) {
      const visual = flightView(now);
      const interval = renderer.fallback ? 32 : renderer.software ? 24 : 14;
      if (now - lastRender >= interval || lastRender === 0) {
        paint(visual, motion.matches ? 0 : now * .001);
        lastRender = now;
      }
      const crossing = visual - 1;
      const veil = motion.matches ? 0 :
        fadeBetween(.16, .44, crossing) * (1 - fadeBetween(.68, .91, crossing));
      story.style.setProperty('--transit-veil', (veil * .86).toFixed(3));
    }
    if (inStory && (flight || shown !== target || !motion.matches)) {
      frame = requestAnimationFrame(tick);
    }
  }

  function onChapterJump(event) {
    const route = event.detail;
    if (!enabled) return;
    if (route?.phase === 'prepare') {
      const fromBlackHole = route.sourceY >= points[1] - height * .16 &&
        route.sourceY < points[2] - height * .21;
      const destination = { writing: 2, making: 3 }[route.destination];
      flight = fromBlackHole && destination && !motion.matches ?
        { start: null, destination } : null;
    }
    if (route?.phase === 'arrive' && flight) flight.start = performance.now();
    update(true);
  }

  // Images ship with the site. Both renderers keep a procedural first frame.
  const maps = {};
  const rasters = {};
  const mapRoot = new URL('../img/cosmos/', document.currentScript.src);
  function loadMaps() {
    for (const [name,file] of Object.entries({ Galaxy:'galaxy', Solar:'sun', Globe:'earth', Clouds:'clouds' })) {
      const image = new Image();
      image.onload = () => {
        maps[name] = image;
        if (renderer && !renderer.fallback && !gl.isContextLost()) uploadMap(renderer, name, image);
        update(true);
      };
      image.src = new URL(file+'.webp',mapRoot);
    }
  }

  function drawCpuGiant(ctx,{x,y,r,time,opacity}) {
    ctx.save();
    ctx.globalAlpha *= opacity;
    const halo = ctx.createRadialGradient(x,y,r*.88,x,y,2.2*r);
    halo.addColorStop(0,'#f79b3790');
    halo.addColorStop(.17,'#f08a294a');
    halo.addColorStop(.48,'#d66d1620');
    halo.addColorStop(1,'transparent');
    ctx.fillStyle = halo;
    ctx.fillRect(x-2.2*r,y-2.2*r,4.4*r,4.4*r);
    ctx.fillStyle = maps.Solar ? '#572800' : '#e89e42';
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fill();
    if (maps.Solar) {
      ctx.translate(x,y);
      ctx.rotate(.018*Math.sin(time*.065));
      ctx.globalCompositeOperation = 'screen';
      ctx.filter = 'brightness(1.6) saturate(1.15)';
      const span = r/.385;
      ctx.drawImage(maps.Solar,-span/2,-span/2,span,span);
    }
    ctx.restore();
  }

// Canvas fallback. The cached values are inverse radii along numerically
// integrated null geodesics; disk coordinates and emission are evaluated here.
const drawCpuHole = (() => {
  const PI = Math.PI, BC = Math.sqrt(27), H = .14, STEPS = 79, BINS = 540;
  const span = 1 + Math.sqrt(7.3);
  let radii, orbit, bending, surface, pixels, mesh, meshKey = '', lastFrame = -1;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function smooth(a, b, v) {
    const q = clamp((v-a)/(b-a), 0, 1);
    return q*q*(3-2*q);
  }
  function buildRays() {
    orbit = new Float32Array(BINS*STEPS);
    radii = new Float32Array(BINS);
    bending = new Float32Array(BINS);
    for (let k = 0; k < BINS; ++k) {
      const s = k/(BINS-1)*span-1;
      const radius = 1 + s*Math.abs(s);
      radii[k] = radius;
      let u=0, v=1/Math.max(.012, BC*radius), end=false;
      bending[k] = 8.0;
      for (let n=1; n<STEPS; n++) {
        if (!end) {
          const a1=u*(3*u-1), um=u+.5*H*v, a2=um*(3*um-1);
          const un=um+.25*H*H*a1, a3=un*(3*un-1);
          const ue=u+H*v+.5*H*H*a2, a4=ue*(3*ue-1);
          const next=u+H*v+H*H/6*(a1+a2+a3);
          v+=H/6*(a1+2*a2+2*a3+a4);
          if(next>=.5) {end=true;u=.5;}
          else if(next<=0) {
            bending[k]=H*(n-1+u/(u-next))-PI;
            end=true;u=next;
          } else u=next;
        }
        orbit[k*STEPS+n]=u;
      }
    }
  }
  function bin(radius) {
    const d=radius-1;
    return clamp((1+Math.sign(d)*Math.sqrt(Math.abs(d)))*(BINS-1)/span,0,BINS-1.0001);
  }
  function buildMesh(res, view) {
    const w=2*Math.ceil(7.88*res)+1, h=2*Math.ceil(3.32*res)+1;
    if (!surface) surface=document.createElement('canvas');
    surface.width=w;surface.height=h;
    const sc=surface.getContext('2d');
    pixels=sc.createImageData(w,h);
    const rgba=pixels.data;
    const mu=.205-.13*view, sini=Math.sqrt(1-mu*mu);
    const roll=-.21+.18*view, cr=Math.cos(roll), sr=Math.sin(roll);
    const sample=[], ids=[];
    for(let y=0; y<h; y++) {
      const py=((h-1)*.5-y)/res;
      for(let x=0; x<w; x++) {
        const px=(x-(w-1)*.5)/res, rr=Math.sqrt(px*px+py*py);
        if(rr>8.15) continue;
        const idx=y*w+x, off=idx*4;
        const cover=1-smooth(1-.48/res,1+.48/res,rr);
        rgba[off+3]=Math.round(255*cover);
        const ex=px/Math.max(rr,1e-5), ey=py/Math.max(rr,1e-5);
        const dx=ex*cr+ey*sr, dy=ey*cr-ex*sr;
        let phi=Math.atan2(mu,-dy*sini), tr=1, start=sample.length/10;
        const bk=bin(rr), k=Math.floor(bk), fraction=bk-k;
        for(let j=0; j<4 && phi<(STEPS-1)*H && tr>.007; j++,phi+=PI) {
          const an=phi/H, n=Math.floor(an), f=an-n, i=k*STEPS+n;
          const lo=orbit[i]+f*(orbit[i+1]-orbit[i]);
          const hi=orbit[i+STEPS]+f*(orbit[i+STEPS+1]-orbit[i+STEPS]);
          const inv=lo+fraction*(hi-lo);
          if(inv<=1/39 || inv>=1/6) continue;
          const r=1/inv, opacity=.91*smooth(6,7.4,r)*(1-smooth(23,39,r));
          if(opacity<.003) continue;
          const omega=inv*Math.sqrt(inv), az=Math.atan2(mu*Math.sin(phi)*dy-sini*Math.cos(phi),Math.sin(phi)*dx);
          const g=Math.sqrt(1-3*inv)/Math.max(.32,1+omega*BC*rr*sini*dx);
          const heat=Math.min(1.65,Math.pow(8*inv,.72)*g);
          const gold=smooth(.28,.8,heat), cream=smooth(.65,1.39,heat);
          const skyG=(.15+.37*gold)*(1-cream)+.86*cream;
          const skyB=(.032+.148*gold)*(1-cream)+.66*cream;
          const lr=Math.log(r), flux=tr*opacity*6.2*Math.pow(1-Math.sqrt(6*inv),.55)*Math.pow(9.2*inv,1.92)*g*g*g;
          sample.push(flux,skyG,skyB,lr,az,3*omega,2*az+5.8*lr,3*az-6.5*lr,16*lr,40*lr);
          tr*=1-opacity;
        }
        if(sample.length/10>start) {
          const alpha=1-(1-cover)*tr;
          rgba[off+3]=Math.round(255*alpha);
          ids.push(off,start,sample.length/10,1/Math.max(alpha,.001));
        }
      }
    }
    mesh={sc, ids:new Float32Array(ids), sample:new Float32Array(sample),res};
  }
  const tone=new Uint8Array(4097);
  for(let i=0;i<tone.length;i++) tone[i]=Math.round(255*Math.pow(1-Math.exp(-i/256),1/2.2));
  function shade(t) {
    const {sc,ids,sample:a}=mesh, rgba=pixels.data;
    for(let k=0;k<ids.length;k+=4) {
      let r=0,g=0,b=0;
      for(let n=ids[k+1]*10;n<ids[k+2]*10;n+=10) {
        const dt=t*a[n+5], ph=a[n+4]-dt;
        const spiral=Math.sin(a[n+6]-2*dt);
        const eddy=Math.sin(a[n+7]-3*dt+.7*spiral);
        const warp=1.4*spiral+.85*eddy;
        const broad=.5+.5*Math.sin(a[n+8]+warp);
        const middle=Math.sin(a[n+9]+1.8*warp+.6*Math.sin(ph+a[n+3]));
        const fine=Math.sin(93*a[n+3]+3.6*warp+1.3*middle);
        const streak=Math.sin(73*a[n+3]+7*Math.sin(5*ph+13*a[n+3])+.8*middle);
        const grain=Math.sin(118*a[n+3]+2*streak+11*ph);
        const density=.62+.19*broad+.17*eddy+.10*middle+.12*fine+.16*streak+.12*grain;
        const value=a[n]*density;
        r+=value;g+=value*a[n+1];b+=value*a[n+2];
      }
      const off=ids[k], f=256*ids[k+3];
      rgba[off]=tone[clamp(Math.round(r*f),0,4096)];
      rgba[off+1]=tone[clamp(Math.round(g*f),0,4096)];
      rgba[off+2]=tone[clamp(Math.round(b*f),0,4096)];
    }
    sc.putImageData(pixels,0,0);
  }
  function bendAt(r) {
    if(r>8.2) {const ib=1/(BC*r);return ib*(4+ib*(11.78097+ib*42.66667));}
    const b=bin(r), i=Math.floor(b);
    return bending[i]+(b-i)*(bending[i+1]-bending[i]);
  }
  function imageRadius(angle, focal, hi) {
    let lo=1.001;
    for(let i=0;i<13;i++) {
      const r=.5*(lo+hi);
      if(Math.atan(r/focal)-bendAt(r)<angle) lo=r; else hi=r;
    }
    return .5*(lo+hi);
  }
  function drawStars(ctx,s,cx,cy,r,height,opacity) {
    const focal=clamp(3.4*r,.17*height,.6*height)/r;
    for(const star of s) {
      const dx=star.x-cx,dy=star.y-cy,dist=Math.hypot(dx,dy),rs=dist/r;
      if(rs>7) continue;
      const angle=Math.atan(rs/focal), direction=Math.atan2(dy,dx);
      const ux=Math.cos(direction),uy=Math.sin(direction);
      const size=clamp(star.size??.8,.35,2.5);
      ctx.fillStyle=star.blue?'#b5d9fd':'#fff1da';
      ctx.strokeStyle=ctx.fillStyle;ctx.lineCap='round';
      for(let parity=rs<=3?0:1;parity<2;parity++) {
        const side=parity?-1:1;
        const ri=imageRadius(side*angle,focal,Math.max(9,rs+3*Math.sqrt(focal)));
        const db=(bendAt(ri+.003)-bendAt(ri-.003))/.006;
        const radial=1/((1+(rs/focal)**2)*(1/(1+(ri/focal)**2)-focal*db));
        const tangential=ri/Math.max(rs,.00001);
        const gain=clamp(radial*tangential,.09,1);
        ctx.globalAlpha=clamp(opacity*(star.alpha??.75)*gain,0,1);
        if(tangential>1.65 && size*tangential>1.05) {
          const a=direction+parity*PI, half=dist<=size?PI:Math.asin(Math.min(.995,size/dist));
          ctx.lineWidth=Math.max(.4,2*size*radial);
          ctx.beginPath();ctx.arc(cx,cy,ri*r,a-half,a+half);ctx.stroke();
          if(half===PI) break;
        } else {
          const dotSize=size*Math.sqrt(clamp(radial*tangential,.15,1.6));
          ctx.beginPath();ctx.arc(cx+side*ri*r*ux,cy+side*ri*r*uy,dotSize,0,PI*2);ctx.fill();
        }
      }
    }
  }
  return function drawCpuHole(ctx,{x,y,r,width,height,time,opacity=1,view=0,stars=[]}) {
    if(!(r>.1) || opacity<=.002) return;
    if(!orbit) buildRays();
    const res=r<13?12:r<33?20:r<72?27:34;
    const tilt=Math.round(clamp(view,0,1)*20)/20;
    const key=res+'-'+tilt, frame=Math.floor(time*18);
    if(key!==meshKey) {buildMesh(res,tilt);meshKey=key;lastFrame=-1;}
    if(frame!==lastFrame) {shade(frame/18);lastFrame=frame;}
    ctx.save();
    drawStars(ctx,stars,x,y,r,height,opacity);
    ctx.globalAlpha=opacity;ctx.imageSmoothingEnabled=true;
    ctx.drawImage(surface,x-surface.width*r/(2*res),y-surface.height*r/(2*res),surface.width*r/res,surface.height*r/res);
    ctx.restore();
  };
})();

const cpuPlanetRenderer = (() => {
  let world = null;
  let moon = null;
  const mix = (a,b,t) => a + (b-a)*t;
  const clip = value => Math.max(0, Math.min(1,value));
  const smooth = (a,b,x) => {
    const t = clip((x-a)/(b-a));
    return t*t*(3-2*t);
  };
  const sample255 = Array.from({length:2049}, (_, i) =>
    Math.round(255 * (1 - Math.exp(-i * .00134)) ** .455)
  );
  const tone = val => sample255[Math.min(2048, Math.max(0,Math.round(val*1024)))];

  function hash(x,y) {
    let n = Math.imul(x,374761393) ^ Math.imul(y,668265263);
    n = Math.imul(n ^ (n >>> 13),1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function noise(x,y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x-ix;
    const fy = y-iy;
    const u = fx*fx*(3-2*fx);
    const v = fy*fy*(3-2*fy);
    return mix(mix(hash(ix,iy),hash(ix+1,iy),u),mix(hash(ix,iy+1),hash(ix+1,iy+1),u),v);
  }

  function detail(x,y) {
    return .63*noise(x,y)+.27*noise(x*2.14+11,y*2.24+5)+.10*noise(x*4.52-8,y*4.43-6);
  }

  function ellipse(x,y,cx,cy,rx,ry) {
    return (Math.hypot((x-cx)/rx,(y-cy)/ry)-1)*Math.min(rx,ry);
  }

  function createPage(size) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ink = canvas.getContext('2d');
    return {canvas,ink,pixels:ink.createImageData(size,size),size};
  }

  function setupEarth(size) {
    const page = createPage(size);
    page.geometry = new Float32Array(size*size*4);
    page.last = -Infinity;
    const { data } = page.pixels;
    const ct=Math.cos(.25), st=Math.sin(.25);
    for (let y=0;y<size;y++) {
      const dy=1-(y+.5)*2/size;
      for (let x=0;x<size;x++) {
        const dx=(x+.5)*2/size-1;
        const pixel=y*size+x;
        const r2=dx*dx+dy*dy;
        if (r2>=1) continue;
        const z=Math.sqrt(1-r2);
        const k=pixel*4;
        page.geometry[k]=Math.atan2(dx,z*ct-dy*st);
        page.geometry[k+1]=Math.asin(dy*ct+z*st);
        page.geometry[k+2]=-.835*dx+.349*dy+.426*z;
        page.geometry[k+3]=(1-z)**3.5;
        data[pixel*4+3]=Math.min(255,(1-Math.sqrt(r2))*size*142);
      }
    }
    return page;
  }

  function earthFrame(time, mobile) {
    const size=mobile?208:320;
    if (!world || world.size!==size) world=setupEarth(size);
    if (time-world.last<.12 && time>=world.last) return world.canvas;
    world.last=time;
    for (const name of ['Globe','Clouds']) {
      if (!rasters[name] && maps[name]) {
        const tile=document.createElement('canvas');
        tile.width=maps[name].width;
        tile.height=maps[name].height;
        const brush=tile.getContext('2d');
        brush.drawImage(maps[name],0,0);
        rasters[name]=brush.getImageData(0,0,tile.width,tile.height);
      }
    }
    const { geometry, pixels, ink }=world;
    const { data }=pixels;
    const atlas=rasters.Globe, weather=rasters.Clouds;
    for (let k=0;k<data.length;k+=4) {
      if (!data[k+3]) continue;
      const lon=geometry[k]+.29+.006*time, lat=geometry[k+1];
      const u=.5+lon/(2*Math.PI), v=clip(.5-lat/Math.PI);
      const index=(map,longitude)=>4*(Math.min(map.height-1,Math.floor(v*map.height))*map.width+
        Math.floor((longitude-Math.floor(longitude))*map.width));
      const cloud=weather ? .88*weather.data[index(weather,u+time*.00018)]/255 : 0;
      const lit=.065+1.12*Math.max(0,geometry[k+2])**.55;
      const rim=geometry[k+3]*smooth(-.18,.27,geometry[k+2]);
      const offset=atlas ? index(atlas,u) : 0;
      for (let c=0;c<3;c++) {
        const ground=atlas ? atlas.data[offset+c] : 20+22*c;
        data[k+c]=mix(ground,234+7*c,cloud)*lit+(10+26*c)*rim;
      }
    }
    ink.putImageData(pixels,0,0);
    return world.canvas;
  }

  function moonFrame() {
    if (moon) return moon;
    const {canvas,ink,pixels,size}=createPage(116);
    const craters=Array.from({length:95},(_,i)=>({
      x:hash(i,41)*2.8-1.4,y:hash(i,53)*2.4-1.2,
      r:.028+.17*hash(i,29)**3
    }));
    const {data}=pixels;
    for (let y=0;y<size;y++) {
      const ny=1-(y+.5)*2/size;
      for (let x=0;x<size;x++) {
        const nx=(x+.5)*2/size-1;
        const r2=nx*nx+ny*ny;
        if (r2>=1) continue;
        const nz=Math.sqrt(1-r2);
        const lon=Math.atan2(nx,nz);
        const lat=Math.asin(ny);
        const irregular=detail(lon*11+30,lat*11+14);
        const grains=noise(lon*61+19,lat*64+21);
        const coast=Math.min(ellipse(lon,lat,-.35,.19,.35,.32),
          ellipse(lon,lat,.28,.4,.27,.35),ellipse(lon,lat,-.17,-.36,.25,.26));
        const maria=1-smooth(-.12,.065,coast+(irregular-.5)*.27);
        let relief=0;
        for (const c of craters) {
          const dx=lon-c.x;
          const dy=lat-c.y;
          if (Math.abs(dx)>c.r*1.24 || Math.abs(dy)>c.r*1.24) continue;
          const d=Math.hypot(dx,dy)/c.r;
          const slope=(-dx*.71+dy*.61)/(Math.max(.015,d)*c.r);
          relief+=smooth(.60,.95,d)*(1-smooth(.96,1.25,d))*(.06+.19*slope);
          relief-=(1-smooth(.23,.9,d))*(.10+.09*slope);
        }
        const light=.020+Math.max(0,-.68*nx+.31*ny+.66*nz)*.89;
        const surface=clip(.43+.27*irregular+.13*grains-.25*maria+relief)*light;
        const p=(y*size+x)*4;
        data[p]=tone(surface*.95);
        data[p+1]=tone(surface*.92);
        data[p+2]=tone(surface*.89);
        data[p+3]=Math.min(255,(1-Math.sqrt(r2))*size*140);
      }
    }
    ink.putImageData(pixels,0,0);
    moon=canvas;
    return moon;
  }

  return function draw(ctx, { x,y,r,width,height,time,stage,mobile,opacity=1 }) {
    if (r<1 || opacity<.001) return;
    ctx.save();
    ctx.globalAlpha*=opacity;
    const approach=clip(stage);
    const drift=Math.sin(time*.071+approach*.72);
    const moonR=r*(.152-.022*approach);
    const away=width-x<r*1.51?-1:1;
    const moonX=Math.min(width-moonR*1.12,Math.max(moonR*1.12,x+away*r*(1.37+approach*.08+drift*.045)));
    const moonY=Math.max(moonR*1.22,y-r*(.66+.15*approach));
    ctx.drawImage(moonFrame(),moonX-moonR,moonY-moonR,moonR*2,moonR*2);

    const haze=ctx.createRadialGradient(x,y,r*.93,x,y,r*1.056);
    haze.addColorStop(0,'rgba(79,157,247,0)');
    haze.addColorStop(.30,'rgba(95,172,255,.53)');
    haze.addColorStop(.44,'rgba(65,141,239,.46)');
    haze.addColorStop(.67,'rgba(40,105,212,.12)');
    haze.addColorStop(1,'rgba(40,105,212,0)');
    ctx.fillStyle=haze;
    ctx.fillRect(x-r*1.15,y-r*1.15,r*2.30,r*2.30);
    ctx.drawImage(earthFrame(time,mobile),x-r,y-r,r*2,r*2);
    ctx.restore();
  };
})();

function drawCpuPlanets(ctx, scene) {
  cpuPlanetRenderer(ctx,scene);
}

  const softwareCanvas = document.querySelector('.stage .software');
  const ink = softwareCanvas.getContext('2d');
  const cpuStars = [];

  const cpuColors = [
    ['#09060e','#240d16','#571c17'],
    ['#06080f','#11101f','#211426'],
    ['#060e19','#102438','#25486a'],
    ['#040c17','#122a41','#23456e']
  ];

  function grainSeed(number) {
    const n = Math.sin(number * 12.9898 + 78.233) * 43758.5453123;
    return n - Math.floor(n);
  }

  for (let i = 0; i < 179; i++) {
    const seed = i * 9;
    cpuStars.push({
      rawX: grainSeed(seed + 1), rawY: grainSeed(seed + 2),
      size: .27 + grainSeed(seed + 3) ** 4 * 1.66,
      light: .18 + grainSeed(seed + 4) ** 2 * .78,
      blue: grainSeed(seed + 5) > .43,
      x: 0,y: 0,alpha: 0
    });
  }
  function cpuSky(target,look,mode,time,progress,lens=0) {
    const first = cpuColors[Math.floor(mode)];
    const second = cpuColors[Math.ceil(mode)];
    const phase = mode - Math.floor(mode);
    const colors = first === second ? first : first.map((color, i) => {
      const a = parseInt(color.slice(1), 16);
      const b = parseInt(second[i].slice(1), 16);
      const red = Math.round(mix(a >> 16, b >> 16, phase));
      const green = Math.round(mix((a >> 8) & 255, (b >> 8) & 255, phase));
      const blue = Math.round(mix(a & 255, b & 255, phase));
      return 'rgb(' + red + ',' + green + ',' + blue + ')';
    });
    const radius = Math.max(width,height) * .67;
    const field = target.createRadialGradient(look.x,look.y,0,look.x,look.y,radius);
    field.addColorStop(0,colors[2]);
    field.addColorStop(.52,colors[1]);
    field.addColorStop(1,colors[0]);
    target.fillStyle = field;
    target.fillRect(0,0,width,height);
    target.save();
    if (maps.Galaxy) {
      const scale = Math.max(width*1.35,height*2.02+width*.93);
      target.save();
      target.translate(width*.54,height*.48);
      target.rotate(-.39);
      target.globalCompositeOperation='screen';
      target.globalAlpha=.55;
      target.drawImage(maps.Galaxy,-scale*(.53-progress*.009),-scale*.25,scale,scale*.5);
      target.restore();
    }
    for (let i = 0; i < cpuStars.length; i++) {
      const star = cpuStars[i];
      star.x = ((star.rawX + 1 - progress * .018 * (1 + star.size)) % 1) * width;
      star.y = ((star.rawY + 1 + progress * .012 * (1 + star.size)) % 1) * height;
      const behindText = compact.matches ? star.y > height * .44 : star.x < width * .40;
      star.alpha = star.light * (behindText ? .38 : 1) * (.91 + .09 * Math.sin(i * 6.4 + time * .97));
      const r = Math.hypot(star.x - look.x,star.y-look.y);
      target.globalAlpha = star.alpha * (r < 3.0 * look.r ? 1 - lens : 1);
      target.fillStyle = star.blue ? '#bad4ff' : '#ffe4cd';
      target.beginPath();
      target.arc(star.x,star.y,star.size,0,Math.PI*2);
      target.fill();
    }
    target.restore();
  }

  function cpuOrbit(target,planet,stage,time,progress) {
    cpuSky(target,planet,progress >= 2.5 ? 3 : 2,time,progress);
    drawCpuPlanets(target,{
      ...planet,width,height,time,stage,opacity:1,mobile:compact.matches
    });
  }

  function cpuPass(ctx,look,earth,u,time) {
    if (u < .59) {
      cpuSky(ctx,look,1,time,1+u,1);
      const view=fadeBetween(0,.58,u);
      ctx.save();
      ctx.translate(look.x,look.y);
      ctx.rotate(.23*view);
      drawCpuHole(ctx,{x:0,y:0,r:look.r,width,height,time,view,
        stars:cpuStars.map(star=>({...star,x:star.x-look.x,y:star.y-look.y}))});
      ctx.restore();
      ctx.fillStyle='rgba(1,2,5,'+fadeBetween(.42,.59,u)+')';
      ctx.fillRect(0,0,width,height);
      return;
    }
    const arrival=fadeBetween(.59,1,u);
    const coast=1-arrival;
    const zoom=1/(1+.54*coast);
    ctx.fillStyle='#010205';
    ctx.fillRect(0,0,width,height);
    cpuSky(ctx,earth,2,time,2);
    drawCpuPlanets(ctx,{x:earth.x-.064*width*coast*zoom,y:earth.y-.037*height*coast*zoom,
      r:earth.r*zoom,width,height,time,stage:0,mobile:compact.matches});
    ctx.fillStyle='rgba(1,2,5,'+coast+')';
    ctx.fillRect(0,0,width,height);
  }

  function drawSoftware(progress,time,look,earth,mode,transit,stage,blend) {
    if (mode === 2) {
      cpuOrbit(ink,earth,stage,time,progress);
      return;
    }
    if (mode === 1) {
      cpuPass(ink,look,earth,transit,time);
      return;
    }
    const lunar = fadeBetween(.18,.88,blend);
    const mobile = compact.matches;
    cpuSky(ink,look,blend,time,progress,lunar);
    if (lunar < .997) {
      drawCpuGiant(ink,{...look,width,height,time,opacity:1-lunar,mobile});
    }
    if (lunar > .003) {
      drawCpuHole(ink,{...look,width,height,time,opacity:lunar,view:0,stars:cpuStars});
    }
  }


  const cosmos = document.querySelector('.stage .cosmos');
  const station = document.querySelector('.stage .station');
  const stationInk = station.getContext('2d');
  const gl = cosmos.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    powerPreference: 'high-performance'
  });
  let renderer = null;
  let stationVisible = false;

  function softRenderer() {
    return ink ? { fallback: true, software: true } : null;
  }

  function chooseRenderer() {
    return buildRenderer() || softRenderer();
  }

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error);
    }
    return shader;
  }

  const mapNames = ['Galaxy','Solar','Globe','Clouds'];
  function uploadMap(device,name,image) {
    const unit=mapNames.indexOf(name);
    gl.activeTexture(gl.TEXTURE0+unit);
    gl.bindTexture(gl.TEXTURE_2D,device.textures[unit]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.uniform4f(device.uniforms.Maps,...mapNames.map(key=>maps[key]?1:0));
  }

  function buildRenderer() {
    if (!gl) return null;
    const vertexSource = '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);gl_Position=vec4(p*2.0-1.0,0.0,1.0);}';
    try {
      const vertex = compile(gl.VERTEX_SHADER, vertexSource);
      const source = document.querySelector('#cosmos-shader').textContent.trimStart();
      const fragment = compile(gl.FRAGMENT_SHADER, source);
      const program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindVertexArray(gl.createVertexArray());
      const uniforms = {};
      for (const name of ['Viewport', 'Center', 'EarthCenter', 'Radius', 'EarthRadius',
        'Time', 'Stage', 'Travel', 'Mix', 'View', 'Quality', 'Mode', 'Maps']) {
        uniforms[name] = gl.getUniformLocation(program, 'u' + name);
      }
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const software = info && /SwiftShader|llvmpipe|Software|lavapipe/i.test(
        gl.getParameter(info.UNMASKED_RENDERER_WEBGL) || '');
      const device = { uniforms, software, textures: [] };
      for (const [unit,name] of mapNames.entries()) {
        device.textures[unit]=gl.createTexture();
        gl.activeTexture(gl.TEXTURE0+unit);
        gl.bindTexture(gl.TEXTURE_2D,device.textures[unit]);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array(3));
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.uniform1i(gl.getUniformLocation(program,'u'+name),unit);
        if (maps[name]) uploadMap(device,name,maps[name]);
      }
      return device;
    } catch (error) {
      console.error('Cosmos shader could not start.', error);
      return null;
    }
  }

  const skyCameras = [
    { x: .749, y: .452, radius: .258 },
    { x: .721, y: .429, radius: .126 },
    { x: .731, y: .44, radius: .216 },
    { x: .861, y: .59, radius: .323 }
  ];
  const fadeBetween = (from, to, value) => ease(clamp((value - from) / (to - from)));
  let gpuScale = 1;

  function camera(a, b, fraction) {
    const x = mix(a.x,b.x,fraction);
    const y = mix(a.y,b.y,fraction);
    const radius = mix(a.radius,b.radius,fraction);
    const narrow = compact.matches;
    return {
      x: width * (narrow ? .52 + (x - .73) * .53 : x),
      y: height * (narrow ? .114 + .288 * y : y),
      r: Math.min(width,height) * radius * (narrow ? 1.16 : 1)
    };
  }

  function resizeArt() {
    const narrow = compact.matches;
    const maxWidth = renderer.software ? (narrow ? 470 : 800) : (narrow ? 675 : 1420);
    const maxHeight = renderer.software ? 600 : 1050;
    gpuScale = Math.min(devicePixelRatio || 1, maxWidth / width, maxHeight / height);
    const displayScale = Math.min(devicePixelRatio || 1, 1.55);
    if (renderer.fallback) {
      const cpuScale = Math.min(devicePixelRatio || 1, 1150 / width, 920 / height);
      softwareCanvas.width = Math.max(2, Math.round(width * cpuScale));
      softwareCanvas.height = Math.max(2, Math.round(height * cpuScale));
      ink.setTransform(cpuScale,0,0,cpuScale,0,0);
    } else {
      cosmos.width = Math.max(2, Math.round(width * gpuScale));
      cosmos.height = Math.max(2, Math.round(height * gpuScale));
      gl.viewport(0,0,cosmos.width,cosmos.height);
    }
    station.width = Math.max(2, Math.round(width * displayScale));
    station.height = Math.max(2, Math.round(height * displayScale));
    stationInk?.setTransform(displayScale, 0, 0, displayScale, 0, 0);
    stationVisible = false;
  }

  function drawStation(planet, stage, opacity, time) {
    if (!stationInk || (!stationVisible && opacity <= .001)) return;
    stationInk.clearRect(0,0,width,height);
    stationVisible = opacity > .001;
    if (!stationVisible) return;
    const {x,y,r} = planet;
    const narrow = compact.matches;
    const span = r * ((narrow ? 1.1 : 1.22) + stage * (narrow ? .65 : .9));
    const rigX = Math.min(width-span*.48, Math.max(span*.48,x+r*(.42-.99*stage)));
    const rigY = Math.min(height-span*.21,y+r*(.94-1.18*stage)+1.7*Math.sin(time*.2));
    stationInk.save();
    stationInk.globalAlpha = opacity;
    drawEarthStationRig(stationInk, rigX, rigY, span / 7.5, time, stage);
    stationInk.restore();
  }

  function paint(progress, time) {
    if (!renderer || !width || !height || (!renderer.fallback && gl.isContextLost())) return;
    const stage = clamp(progress - 2);
    const toOrbit = progress >= 2;
    const crossing = progress > 1 && !toOrbit && !motion.matches;
    const mode = toOrbit ? 2 : crossing ? 1 : 0;
    const transit = crossing ? progress - 1 : 0;
    const holeBlend = ease(clamp(progress));
    const earth = camera(skyCameras[2], skyCameras[3], ease(stage));
    const cameraView = camera(skyCameras[0], skyCameras[1],holeBlend);
    const plunge = fadeBetween(0,.59,transit);
    if (crossing) {
      cameraView.x = mix(cameraView.x, width * (compact.matches ? .51 : .58), plunge);
      cameraView.y = mix(cameraView.y, height * .47, plunge);
      cameraView.r *= Math.exp(3.15 * plunge);
    }
    if (renderer.fallback) {
      drawSoftware(progress,time,cameraView,earth,mode,transit,stage,holeBlend);
      drawStation(earth,stage,toOrbit ? 1 : fadeBetween(.89,.99,transit),time);
      return;
    }

    const uniforms = renderer.uniforms;
    gl.uniform2f(uniforms.Viewport,cosmos.width,cosmos.height);
    gl.uniform2f(uniforms.Center,cameraView.x * gpuScale,(height-cameraView.y) * gpuScale);
    gl.uniform2f(uniforms.EarthCenter,earth.x * gpuScale,(height-earth.y) * gpuScale);
    gl.uniform1f(uniforms.Radius,cameraView.r * gpuScale);
    gl.uniform1f(uniforms.EarthRadius,earth.r * gpuScale);
    gl.uniform1f(uniforms.Time,time % 900);
    gl.uniform1f(uniforms.Stage,stage);
    gl.uniform1f(uniforms.Travel,transit);
    gl.uniform1f(uniforms.Mix,holeBlend);
    gl.uniform1f(uniforms.View,plunge);
    gl.uniform1f(uniforms.Quality,renderer.software || compact.matches ? 0 : 1);
    gl.uniform1i(uniforms.Mode,mode);
    gl.drawArrays(gl.TRIANGLES,0,3);
    const opacity = toOrbit ? 1 : fadeBetween(.89,.99,transit);
    drawStation(earth,stage,opacity,time);
  }



  // Build the station once in its own coordinate system. Depth-sort its
  // convex faces each frame so the nearer arrays can occult the hull.
  const stationModel = (() => {
    const faces=[];
    const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const unit=v=>v.map(n=>n/Math.hypot(...v));
    function face(vertices,material) {
      const edge=i=>vertices[i].map((v,k)=>v-vertices[0][k]);
      const n=unit(cross(edge(1),edge(2)));
      faces.push({vertices,n,material});
    }
    function tube(a,b,r,material,sides=8) {
      const dir=unit(b.map((v,k)=>v-a[k]));
      const u=unit(cross(dir,Math.abs(dir[1])<.8?[0,1,0]:[1,0,0]));
      const v=cross(dir,u);
      const ring=center=>Array.from({length:sides},(_,i)=>{
        const t=2*Math.PI*i/sides;
        return center.map((q,k)=>q+r*(u[k]*Math.cos(t)+v[k]*Math.sin(t)));
      });
      const A=ring(a), B=ring(b);
      for(let i=0;i<sides;i++) {
        const j=(i+1)%sides;
        face([A[i],A[j],B[j],B[i]],material);
      }
      face(A.reverse(),material);
      face(B,material);
    }
    const alloy=[159,175,186], porcelain=[226,222,206], brass=[182,129,62], collar=[102,113,124];
    // The main lattice is a triangular truss with alternating diagonal struts.
    for (const [y,z] of [[-.10,.02],[.10,-.09],[.10,.13]]) {
      tube([-3.67,y,z],[3.67,y,z],.034,alloy,5);
    }
    for(let i=0;i<21;i++) {
      const x=-3.65+i*.347;
      tube([x,-.10,.02],[x+.17,.10,-.09],.025,porcelain,4);
      tube([x+.17,.10,-.09],[x+.347,-.10,.02],.023,alloy,4);
    }
    // Paired photovoltaic blankets have copper spars, articulated roots and
    // discrete cell strings, separated by narrow unlit expansion gaps.
    for (const x of [-3.17,-2.02,2.02,3.17]) {
      for(const sign of [-1,1]) {
        const tip=(side,v)=>[x+side,sign*(.26+1.62*v),.05+.51*v+side*.24];
        tube([x,0,0],tip(0,.06),.076,collar);
        for (const side of [-.44,.44]) tube(tip(side,0),tip(side,1),.014,brass,4);
        for(let row=0;row<10;row++) for(let col=0;col<3;col++) {
          const l=-.43+col*.288, h=l+.274, lo=row/10+.008, hi=(row+1)/10-.008;
          const cell=(side,v)=>{const p=tip(side,v);p[2]-=.016;return p;};
          face([cell(l,lo),cell(h,lo),cell(h,hi),cell(l,hi)],
               [37+row%3*3,53+col*3,82+row%4*5]);
        }
        tube(tip(0,0),tip(0,1),.019,brass,5);
      }
    }
    // Pressure modules run both along and across the truss.
    function module(a,b,r) {
      tube(a,b,r,porcelain,14);
      for(const t of [.06,.25,.76,.94]) {
        const point=f=>a.map((n,k)=>n+(b[k]-n)*f);
        tube(point(t-.014),point(t+.014),r*1.035,t===.06||t===.94?collar:alloy,14);
      }
    }
    module([-1.46,0,-.20],[1.44,0,-.20],.188);
    module([0,-.04,-1.53],[0,-.04,.91],.245);
    module([-.72,-.04,-1.03],[.72,-.04,-1.03],.18);
    tube([0,-.04,-1.53],[0,-.04,-1.66],.18,brass,12);
    tube([0,-.04,-1.66],[0,-.04,-1.72],.097,[57,83,104],10);
    for (const x of [-1.27,1.27]) {
      tube([x,0,.1],[x,-.35,.46],.042,alloy);
      for(let i=0;i<5;i++) {
        const z=.45+i*.24;
        face([[x-.23,-.35,z],[x+.23,-.35,z],[x+.23,-.32,z+.215],[x-.23,-.32,z+.215]],porcelain);
      }
    }
    tube([.40,0,-.61],[.83,-.75,-.88],.043,porcelain);
    tube([.83,-.75,-.88],[1.30,-.53,-1.22],.036,alloy);
    return faces;
  })();

  function drawEarthStationRig(ctx,cx,cy,scale,time,approach) {
    const yaw=.32+.28*approach+.042*Math.sin(time*.072);
    const pitch=.64+.11*Math.sin(time*.08+.4);
    const roll=-.28+.14*approach;
    const cyaw=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
    const cr=Math.cos(roll),sr=Math.sin(roll);
    const rotate=([x,y,z])=>{
      const a=x*cyaw+z*sy, b=-x*sy+z*cyaw, c=y*cp-b*sp;
      return [a*cr-c*sr,a*sr+c*cr,y*sp+b*cp];
    };
    const surfaces=stationModel.map(({vertices,n,material})=>{
      const view=vertices.map(rotate);
      const normal=rotate(n);
      const facing=normal[2]>0?-1:1;
      const diffuse=Math.max(0,facing*(-.74*normal[0]-.56*normal[1]-.38*normal[2]));
      const spec=Math.max(0,facing*(-.42*normal[0]-.35*normal[1]-.835*normal[2]))**12;
      const rgb=material.map((v,k)=>Math.round(Math.min(255,v*(.44+.71*diffuse)+spec*(28+4*k))));
      return {view,depth:view.reduce((z,p)=>z+p[2],0)/view.length,color:'rgb('+rgb.join(',')+')'};
    }).sort((a,b)=>b.depth-a.depth);
    ctx.lineJoin='round';
    for(const {view,color} of surfaces) {
      ctx.beginPath();
      for(const [i,[x,y,z]] of view.entries()) {
        const k=scale*12/(12+z);
        if(i===0) ctx.moveTo(cx+x*k,cy+y*k);
        else ctx.lineTo(cx+x*k,cy+y*k);
      }
      ctx.closePath();
      ctx.fillStyle=color;
      ctx.fill();
    }
  }

  function configure() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    flight = null;
    story.style.removeProperty('--transit-veil');
    enabled = !!renderer && (viewOverride ?? !motion.matches);
    cosmos.hidden = !!renderer?.fallback;
    softwareCanvas.hidden = !renderer?.fallback;
    document.documentElement.classList.toggle('art-enabled', enabled);
    toggle.hidden = !renderer;
    toggle.setAttribute('aria-pressed', String(!enabled));
    toggle.textContent = enabled ? '静态阅读' : '开启过场';
    active = -1;
    lastRender = 0;
    if (enabled) resize();
    else nav.forEach(link => link.removeAttribute('aria-current'));
  }

  toggle.addEventListener('click', () => {
    const bar = header.getBoundingClientRect().height;
    const visible = [index, ...scenes.slice().reverse()].find(section => section.getBoundingClientRect().top < bar + 30);
    const changeMode = () => {
      viewOverride = !enabled;
      configure();
      if (visible) scrollTo({top: visible.getBoundingClientRect().top + scrollY - bar, behavior: 'instant'});
      update(true);
    };
    if (document.startViewTransition && !motion.matches) document.startViewTransition(changeMode);
    else changeMode();
  });
  window.addEventListener('scroll', () => update(), { passive: true });
  window.addEventListener('chapter-jump', onChapterJump);
  cosmos.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    renderer = softRenderer();
    configure();
  });
  cosmos.addEventListener('webglcontextrestored', () => {
    renderer = chooseRenderer();
    configure();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else {
      update(true);
    }
  });
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pageshow', resize);
  motion.addEventListener('change', configure);
  if (document.fonts) document.fonts.ready.then(resize);
  renderer = chooseRenderer();
  configure();
  loadMaps();
})();
