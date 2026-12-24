// The whole demo: it starts in Performance, changes to Balanced and back while it runs, and
// the panorama goes on from there, also after a change of the weather.
(async()=>{
 const checks=[],id=name=>document.getElementById(name);
 const state=()=>({ready:id('boot')?.style.display==='none',quality:id('quality').value,mode:globalThis._spatialClouds?.mode,
  captures:globalThis._spatialClouds?.captureStats?.captures??0,failures:globalThis._spatialClouds?.captureStats?.failures??0,frames:_eanpaTest.completedFrames,
  changing:!!globalThis._weather?.diagnostics?.transition?.active,errors:[...document.body.children].filter(e=>e.style?.zIndex==='99').map(e=>e.textContent).join('').slice(0,600),
  pointerLocked:!!document.pointerLockElement||(globalThis._look?.pointerLockRequests??0)>0});
 const until=async(name,reached,seconds=240)=>{
  const began=performance.now();let now;
  while(performance.now()-began<seconds*1000){now=state();if(now.errors||reached(now))break;await new Promise(done=>setTimeout(done,250));}
  checks.push({name,pass:!now.errors&&!now.pointerLocked&&now.failures===0&&!!reached(now),seconds:Math.round((performance.now()-began)/100)/10,...now});return now;
 };
 const choose=(name,value)=>{const e=id(name);e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));};
 let now=await until('it starts with the panorama',s=>s.ready&&s.quality==='performance'&&s.captures>=2);
 for(const quality of ['balanced','performance']){
  const {frames}=now;choose('quality',quality);
  now=await until(`it changes to ${quality} and draws on`,s=>s.ready&&s.quality===quality&&s.frames>frames+60&&s.mode===(quality==='performance'?'banded-world-direction-cloud-panorama':'spatial-current-frame-sky'));
 }
 choose('weather','none');choose('cloud-type','cumulus');await new Promise(done=>setTimeout(done,500));
 now=await until('the weather ends',s=>s.ready&&!s.changing);
 const {captures}=now;await until('new panoramas follow',s=>s.captures>captures+1);
 checks.push({name:'three skies and three tiers are offered',pass:id('skybox').options.length===3&&id('quality').options.length===3});
 return{pass:checks.every(c=>c.pass),checks};
})()
