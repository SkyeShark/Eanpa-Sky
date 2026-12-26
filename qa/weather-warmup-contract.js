// Every weather is ready before it is asked for. A shader that is built only when its
// weather begins stops the picture for as long as that takes.
(async()=>{
 const f=__skyFixture,{weather,sky,camera}=f,p=GPUDevice.prototype,device=f.renderer.backend.device,restore=[],checks=[];let built=[];
 for(const key of ['createRenderPipeline','createRenderPipelineAsync','createComputePipeline','createComputePipelineAsync']){
  const original=p[key];p[key]=function(...args){if(this===device)built.push(`${args[0]?.label||'without a name'} (${globalThis._frameStage})`);return original.apply(this,args);};
  restore.push(()=>{p[key]=original;});
 }
 const frames=async(n,dt)=>{for(let i=0;i<n;i++){await new Promise(requestAnimationFrame);await f.frame(f.time+dt);}};
 const check=(name,more={})=>{checks.push({name,pass:built.length===0&&f.errors.length===0,...built.length?{builds:built.length,first:[...new Set(built)].slice(0,4)}:{},...f.errors.length?{errors:f.errors.slice(0,2)}:{},...more});built=[];};
 // (A refresh of the reflections has shaders of its own; it is not the weather's.)
 const refresh=f.nextEnvironmentAt;f.nextEnvironmentAt=Infinity;
 try{
  for(let i=0;i<400&&f.refreshing;i++)await frames(1,.001);built=[];          // (one that has begun runs to its end first)
  for(const name of Object.keys(weather.WEATHER)){weather.setWeather(name);await frames(2,.05);check(name);}
  // The parts that come later in a weather: the storm's line overhead, a grown tornado, a strike close by.
  weather.setWeather('stormfront');weather.stormFront.clear();weather.stormFront.start(camera,{distance:300});sky.uniforms.front.value.w=1;await frames(2,.05);check('the storm line overhead');
  weather.setWeather('tornado');weather.tornado.clear();weather.tornado.spawn({x:camera.position.x-200,z:camera.position.z-700,age:60});await frames(2,.05);check('a grown tornado',{strength:weather.tornado.position?.strength});
  weather.setWeather('darkstorm');f.impacts.length=0;const armed=weather.debugForceLocalStrike();await frames(16,.09);check('lightning that strikes close by',{armed,impacts:f.impacts.length});
  if(!f.impacts.length){checks.at(-1).pass=false;checks.at(-1).why='no strike came';}
  for(const clouds of ['clear','cumulus','stratus','cirrus']){weather.setWeather('clear');sky.setClouds(clouds);await frames(2,.05);check(`${clouds} without weather`);}
  return{pass:checks.every(c=>c.pass),checks};
 }finally{restore.forEach(fn=>fn());f.nextEnvironmentAt=refresh;}
})()
