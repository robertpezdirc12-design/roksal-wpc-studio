import{Y as k,ka as y}from"./chunk-CMVJH5TQ.js";import"./chunk-HKF3V2H3.js";import{d as v}from"./chunk-GFUOTYO2.js";import"./chunk-FBUNC3QX.js";import"./chunk-3YR6PEFX.js";import"./chunk-H74S7ZBU.js";import"./chunk-SRACXFE6.js";import"./chunk-URE5QMGN.js";import"./chunk-UG5IOKSI.js";import"./chunk-EJ7BJPVM.js";import"./chunk-A2PJSYWZ.js";import"./chunk-JMO3AK5Q.js";import"./chunk-AQO77QMY.js";import"./chunk-TWCH2BB7.js";import"./chunk-IVD57ZOA.js";import"./chunk-PX25GPKT.js";import"./chunk-E5ISJL5K.js";import{k as g}from"./chunk-H7HJQQCM.js";import"./chunk-R266TIGQ.js";var x=t=>String(t??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");function $(t){let e=2166136261,i=2654435769,n=String(t);for(let a=0;a<n.length;a++){let p=n.charCodeAt(a);e=Math.imul(e^p,16777619)>>>0,i=(Math.imul(i+p*(a+11),2654435761)^e>>>5)>>>0}let o="",c=e;for(let a=0;a<32;a++)c=Math.imul(c^i>>>a%24,1664525)+i+1013904223>>>0,o+=(c>>>8&15).toString(16);return`${o.slice(0,8)}-${o.slice(8,12)}-4${o.slice(13,16)}-a${o.slice(17,20)}-${o.slice(20,32)}`}function S(){let t=[];for(let e of Object.values(g.models||{}))t.push(...e.elements||[]);return t}function I(t){let e=1/0,i=1/0,n=1/0,o=-1/0,c=-1/0,a=-1/0,p=t.length?t:S();for(let r of p)e=Math.min(e,r.pos.x-r.L/2),o=Math.max(o,r.pos.x+r.L/2),i=Math.min(i,r.pos.y-r.W/2),c=Math.max(c,r.pos.y+r.W/2),n=Math.min(n,r.pos.z-r.H/2),a=Math.max(a,r.pos.z+r.H/2);isFinite(e)||(e=i=n=0,o=c=a=1e3);let u={x:(e+o)/2,y:(i+c)/2,z:(n+a)/2},l=Math.max(500,Math.hypot(o-e,c-i,a-n))*.75+500,m={x:u.x+l*.72,y:u.y-l*.66,z:u.z+l*.5},d={x:u.x-m.x,y:u.y-m.y,z:u.z-m.z},h=Math.hypot(d.x,d.y,d.z)||1;return{p:m,dir:{x:d.x/h,y:d.y/h,z:d.z/h},up:{x:0,y:0,z:1}}}var E=(t,e)=>`<${t}><X>${e.x}</X><Y>${e.y}</Y><Z>${e.z}</Z></${t}>`,C="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";function w(t){let e=typeof atob<"u"?atob(t):Buffer.from(t,"base64").toString("binary"),i=new Uint8Array(e.length);for(let n=0;n<e.length;n++)i[n]=e.charCodeAt(n);return i}function M(){try{let t=typeof document<"u"?document.getElementById("m3-canvas"):null;if(t&&t.width>0){let i=Math.min(1,1500/Math.max(t.width,t.height)),n=document.createElement("canvas");n.width=Math.max(1,Math.round(t.width*i)),n.height=Math.max(1,Math.round(t.height*i)),n.getContext("2d").drawImage(t,0,0,n.width,n.height);let o=n.toDataURL("image/png");return w(o.split(",")[1]||C)}}catch{}return w(C)}function V(){let t=g.project||{},e=v().filter(s=>s.status!=="ok"),i=S(),n=new Map(i.map((s,l)=>[s.id,{e:s,i:l}])),o=new Date().toISOString(),c="Roksal WPC Studio",a=y("project|"+(t.number||"RS")),p=[];p.push({name:"bcf.version",content:`<?xml version="1.0" encoding="UTF-8"?>
<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>`}),p.push({name:"extensions.xml",content:`<?xml version="1.0" encoding="UTF-8"?>
<Extensions>
  <TopicType><Extension>Issue</Extension></TopicType>
  <TopicStatus><Extension>Open</Extension><Extension>Closed</Extension></TopicStatus>
  <Priority><Extension>High</Extension><Extension>Normal</Extension><Extension>Low</Extension></Priority>
  <TopicLabel><Extension>Kontrola kakovosti</Extension></TopicLabel>
  <Stage><Extension>Projektiranje</Extension><Extension>Izvedba</Extension><Extension>Montaža</Extension></Stage>
</Extensions>`});let u=e.length?e:[{id:"povzetek",name:"Kontrola kakovosti – povzetek",status:"ok",detail:"Vse kontrole so opravljene brez odprtih ugotovitev.",fix:"",refs:[]}];for(let s of u){let l=$("bcf|"+s.id),m=$("bcfvp|"+s.id),d=$("bcfc|"+s.id),h=(s.refs||[]).map(f=>n.get(f)).filter(Boolean).map(f=>({...f.e})),r=I(h.length?h:[]),A=s.status==="pregled"?"PREGLED PROJEKTANTA":s.status==="ocenjeno"?"OCENJENO":"PREVERJENO",T=s.status==="pregled"?"High":s.status==="ocenjeno"?"Normal":"Low";p.push({name:`${l}/markup.bcf`,content:`<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  <Header>
    <File IfcProject="${a}" IsExternal="true"><Filename>${x(t.number||"projekt")}.ifc</Filename></File>
  </Header>
  <Topic Guid="${l}" TopicType="Issue" TopicStatus="Open">
    <Title>${x(s.name)}</Title>
    <Priority>${T}</Priority>
    <CreationDate>${o}</CreationDate>
    <CreationAuthor>${c}</CreationAuthor>
    <Description>${x(s.detail)}${s.fix?" — Priporočeni ukrep: "+x(s.fix):""}</Description>
    <Labels>Kontrola kakovosti</Labels>
    <Labels>${A}</Labels>
  </Topic>
  <Comment Guid="${d}">
    <Date>${o}</Date>
    <Author>${c}</Author>
    <Comment>Ugotovitev kontrole kakovosti (${A}).${s.fix?" Ukrep: "+x(s.fix):""}</Comment>
    <Viewpoint Guid="${m}"/>
  </Comment>
  <Viewpoints Guid="${m}">
    <Viewpoint>${m}.bcfv</Viewpoint>
    <Snapshot>snapshot.png</Snapshot>
    <Index>0</Index>
  </Viewpoints>
</Markup>`});let b=h.map((f,z)=>`<Component IfcGuid="${y("el|"+(f.id||z))}"><OriginatingSystem>${c}</OriginatingSystem><AuthoringToolId>${x(f.id||"")}</AuthoringToolId></Component>`).join("");p.push({name:`${l}/${m}.bcfv`,content:`<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="${m}">
  <Components>
    ${b?`<Selection>${b}</Selection>`:""}
    <Visibility DefaultVisibility="true"/>
  </Components>
  <PerspectiveCamera>
    ${E("CameraViewPoint",r.p)}
    ${E("CameraDirection",r.dir)}
    ${E("CameraUpVector",r.up)}
    <FieldOfView>60</FieldOfView>
  </PerspectiveCamera>
</VisualizationInfo>`}),p.push({name:`${l}/snapshot.png`,content:M()})}return{files:p,count:u.length}}function G(){let{files:t,count:e}=V(),i=k(t),n=`opombe-${g.project?.number||"projekt"}.bcfzip`;if(typeof document<"u"){let o=document.createElement("a");o.href=URL.createObjectURL(i),o.download=n,o.click(),setTimeout(()=>URL.revokeObjectURL(o.href),4e3)}return e}export{V as buildBCF,G as exportBCF};
