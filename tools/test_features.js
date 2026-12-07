// Checks every feature generator: the time computed by the generator must equal the time the NC
// interpreter computes from the generated G-code. Run: node tools/test_features.js
global.window={};
const FEAT=require(require('path').join(__dirname,'../src/')+'features.js');
const NC=require(require('path').join(__dirname,'../src/')+'parser.js');
const base={zs:20,clear:2,rapid:10000,F:1000,Fp:300,Ff:600,S:8000,z:3,rampAngle:3,helixR:3,toolChange:0};
function show(kind,o,title){
  const r=FEAT.run(kind,{...base,...o});
  const by=Object.entries(r.by).filter(([k,v])=>v.len>0||v.t>0).map(([k,v])=>`${k}:${v.len.toFixed(1)}mm/${(v.t*60).toFixed(1)}s`).join('  ');
  let chk='';
  const g=FEAT.gcode(r,{...base,...o},{title});
  if(g){const p=NC.parse(g,{dialect:'iso'});let tf=0,tr=0,lf=0;for(let k=0;k<p.n;k++){if(p.type[k]===0)tr+=p.len[k]/base.rapid;else{tf+=p.len[k]/p.feed[k];lf+=p.len[k]}tf+=p.dwell[k]/60;}
   chk=` | parser: feed ${lf.toFixed(1)}mm, total ${((tf+tr)*60).toFixed(1)}s, warn ${p.warnings.length}`}
  console.log(`\n[${title}] total ${(r.total*60).toFixed(1)} s  ${JSON.stringify(Object.fromEntries(Object.entries(r.info).filter(([k,v])=>typeof v!=='object').map(([k,v])=>[k,typeof v==='number'?+v.toFixed(3):v])))}\n  ${by}${chk}\n  warn: ${r.warnings.join(' | ')}`);
  return {r,g};
}
show('facing',{L:100,W:60,depth:2,ap:2,D:50,ae:35,strategy:'zigzag'},'facing zigzag');
show('facing',{L:100,W:60,depth:4,ap:2,D:50,ae:35,strategy:'oneway'},'facing oneway 2 lev');
show('pocket',{L:80,W:50,depth:10,ap:5,D:10,ae:5,cornerR:10,wallAllow:0,bottom:'soft',strategy:'offset',entry:'plunge'},'pocket offset plunge');
show('pocket',{L:80,W:50,depth:10,ap:5,D:10,ae:5,cornerR:10,wallAllow:0,bottom:'soft',strategy:'zigzag',entry:'helix'},'pocket zigzag helix');
show('pocket',{L:80,W:50,depth:10,ap:5,D:10,ae:5,cornerR:10,wallAllow:0.3,bottom:'hard',bottomAllow:0.2,finishBottom:true,finishWalls:true,apf:10,strategy:'offset',entry:'ramp'},'pocket hard finish ramp');
show('open',{L:80,W:50,depth:10,ap:5,D:10,ae:5,cornerR:0,wallAllow:0,bottom:'soft',open:{xm:true},strategy:'zigzag'},'open xm');
show('open',{L:80,W:50,depth:10,ap:5,D:10,ae:5,cornerR:0,wallAllow:0.3,finishWalls:true,bottom:'soft',open:{xm:true,yp:true},strategy:'zigzag'},'open corner');
show('profile',{shape:'rect',side:'outside',L:80,W:50,cornerR:5,depth:10,ap:5,D:10,ae:3,radialStock:3,wallAllow:0},'profile outer rect');
show('profile',{shape:'rect',side:'inside',L:80,W:50,cornerR:5,depth:10,ap:5,D:10,ae:3,radialStock:0,wallAllow:0},'profile inner rect');
show('profile',{shape:'circle',side:'outside',Dc:40,depth:10,ap:5,D:10,ae:3,radialStock:0,wallAllow:0},'profile circle');
show('profile',{shape:'free',closed:true,side:'outside',perimeter:300,depth:10,ap:5,D:10,ae:3,radialStock:0,wallAllow:0},'profile free');
show('groove',{L:60,W:10,depth:6,ap:2,D:10,ae:5,wallAllow:0,ends:'closed',strategy:'offset',entry:'ramp'},'slot full closed ramp');
show('groove',{L:60,W:16,depth:6,ap:3,D:10,ae:5,wallAllow:0,ends:'both',strategy:'zigzag'},'groove 16 through');
show('circ',{Dp:30,depth:10,ap:2,D:16,ae:8,wallAllow:0,strategy:'helical'},'circ helical');
show('circ',{Dp:60,depth:10,ap:5,D:16,ae:8,wallAllow:0.2,finishWalls:true,strategy:'concentric',entry:'helix',helixR:4},'circ concentric');
show('drill',{d:8.5,depth:20,n:4,cols:4,pitchX:30,cycle:'drill',feedMode:'rev',fn:0.15,S:2000,pointAngle:118,toShoulder:true,retract:'r'},'drill 4');
show('drill',{d:8.5,depth:20,n:2,cols:2,pitchX:30,cycle:'peck',peck:5,feedMode:'rev',fn:0.15,S:2000,pointAngle:118,toShoulder:false,retract:'r'},'peck');
show('drill',{d:10,depth:15,n:2,cols:2,pitchX:30,cycle:'tap',pitch:1.5,S:500,retract:'r'},'tap M10');
show('facing',{L:103,W:150,depth:1.5,ap:0.75,D:40,ae:30,strategy:'offset',overrun:0,aeMode:'max'},'facing offset case-like');
show('pocket',{L:80,W:50,depth:10,ap:5,D:10,ae:7,cornerR:10,wallAllow:0,bottom:'soft',strategy:'offset',entry:'plunge',aeMode:'max'},'pocket offset max');
